import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { AskResult } from "../src/agent/graph.js";
import { createApiApp } from "../src/api.js";
import { mountDemo, readDemoKeys, type Forward } from "../src/demo/demoRoutes.js";
import { PERSONAS, questionsFor } from "../src/demo/questions.js";
import { makeEnv } from "./helpers.js";

const env = makeEnv();
const keysFile = path.join(env.dir, "keys.local.txt");
fs.writeFileSync(
  keysFile,
  [
    `HR_KEY=${env.raw.hr}`,
    `FINANCE_KEY=${env.raw.finance}`,
    `GENERAL_KEY=${env.raw.general}`,
    `REVOKED_KEY=${env.raw.revoked}   # revoked, must return 401`,
    "",
  ].join("\n"),
);

const asked: { team: string; question: string }[] = [];
const ask = async (principal: { team: string }, question: string): Promise<AskResult> => {
  asked.push({ team: principal.team, question });
  return { answer: "ok", citations: [], found: true, trace: [] };
};
const publicDir = path.resolve("public");

// Forward through the real /ask route so authentication and the audit log are the real ones.
const makeApps = () => {
  const plain = createApiApp(env.service, env.keys, ask);
  const demo = createApiApp(env.service, env.keys, ask);
  const forward: Forward = async (rawKey, question) => {
    const res = await request(demo).post("/ask").set("X-API-Key", rawKey).send({ question });
    return { status: res.status, body: res.body };
  };
  mountDemo(demo, { keysFile, publicDir, forward });
  return { plain, demo };
};
const { plain, demo } = makeApps();

describe("demo UI disabled (default)", () => {
  it("serves neither the page nor the demo routes", async () => {
    expect((await request(plain).get("/")).status).toBe(404);
    expect((await request(plain).get("/demo/config")).status).toBe(404);
    expect((await request(plain).post("/demo/ask").send({ persona: "hr", question: "x" })).status).toBe(404);
  });
});

describe("demo UI enabled", () => {
  it("serves the page with a strict CSP", async () => {
    const res = await request(demo).get("/");
    expect(res.status).toBe(200);
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(res.text).toContain("Secure Knowledge Assistant");
    expect((await request(demo).get("/app.js")).status).toBe(200);
  });

  it("lists the four personas with questions and never exposes key material", async () => {
    const res = await request(demo).get("/demo/config");
    expect(res.status).toBe(200);
    expect(res.body.personas.map((p: { id: string }) => p.id)).toEqual(["hr", "finance", "general", "revoked"]);
    for (const p of res.body.personas) expect(p.groups.length).toBeGreaterThan(0);
    const everything = JSON.stringify(res.body) + (await request(demo).get("/")).text + (await request(demo).get("/app.js")).text;
    expect(everything).not.toMatch(/ska_/);
    for (const raw of Object.values(env.raw)) expect(everything).not.toContain(raw);
  });

  it("every persona has at least one recommended question", () => {
    for (const p of PERSONAS) expect(questionsFor(p.id).flatMap((g) => g.questions).length).toBeGreaterThan(0);
  });

  it("rejects unknown personas and invalid questions", async () => {
    const unknown = await request(demo).post("/demo/ask").send({ persona: "admin", question: "x" });
    const empty = await request(demo).post("/demo/ask").send({ persona: "hr", question: "   " });
    const long = await request(demo).post("/demo/ask").send({ persona: "hr", question: "a".repeat(5000) });
    const junk = await request(demo).post("/demo/ask").set("content-type", "application/json").send("{nope");
    expect([unknown.status, empty.status, long.status, junk.status]).toEqual([400, 400, 400, 400]);
  });

  it("forwards each persona with its own key, so the team comes from the key", async () => {
    for (const team of ["hr", "finance", "general"] as const) {
      const res = await request(demo).post("/demo/ask").send({ persona: team, question: `q for ${team}` });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ answer: "ok", citations: [], found: true });
      expect(asked.at(-1)).toEqual({ team, question: `q for ${team}` });
    }
  });

  it("returns the real 401 for the revoked persona", async () => {
    const before = asked.length;
    const res = await request(demo).post("/demo/ask").send({ persona: "revoked", question: "x" });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "unauthorized" });
    expect(asked).toHaveLength(before);
  });

  it("answers 503 when the keys file is missing and 502 when the API is unreachable", async () => {
    const noKeys = createApiApp(env.service, env.keys, ask);
    mountDemo(noKeys, { keysFile: path.join(env.dir, "missing.txt"), publicDir });
    expect((await request(noKeys).post("/demo/ask").send({ persona: "hr", question: "x" })).status).toBe(503);

    const down = createApiApp(env.service, env.keys, ask);
    mountDemo(down, {
      keysFile,
      publicDir,
      forward: async () => {
        throw new Error("connection refused");
      },
    });
    expect((await request(down).post("/demo/ask").send({ persona: "hr", question: "x" })).status).toBe(502);
  });

  it("audit log records the calls under the right team and never a raw key", () => {
    const lines = env.readLog().trim().split("\n").map((l) => JSON.parse(l));
    const okTeams = lines.filter((l) => l.tool === "ask" && l.outcome !== "unauthorized").map((l) => l.team);
    expect(okTeams).toEqual(expect.arrayContaining(["hr", "finance", "general"]));
    expect(lines.some((l) => l.tool === "ask" && l.outcome === "unauthorized")).toBe(true);
    const log = env.readLog();
    for (const raw of Object.values(env.raw)) expect(log).not.toContain(raw);
  });

  it("parses the keys file and ignores trailing comments", () => {
    expect(readDemoKeys(keysFile).REVOKED_KEY).toBe(env.raw.revoked);
    expect(readDemoKeys(path.join(env.dir, "nope.txt"))).toEqual({});
  });
});
