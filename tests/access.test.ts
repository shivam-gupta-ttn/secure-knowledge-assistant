import { describe, expect, it } from "vitest";
import { NOT_FOUND_MESSAGE } from "../src/service.js";
import type { Principal } from "../src/security/keys.js";
import { makeEnv } from "./helpers.js";

const env = makeEnv();
const as = (team: string): Principal => ({ team, keyId: `${team}-test` });
const HR_DOCS = ["hr-leave-policy", "hr-salary-bands", "hr-disciplinary-process"];

describe("list_sources", () => {
  it("general sees exactly the 5 'all' documents", () => {
    const s = env.service.listSources(as("general"));
    expect(s.map((d) => d.doc_id).sort()).toEqual([
      "all-code-of-conduct",
      "all-employee-handbook",
      "all-incident-runbook",
      "all-it-security-handbook",
      "all-office-holiday-list",
    ]);
  });

  it("finance sees 3 finance + 5 all, and no HR titles", () => {
    const s = env.service.listSources(as("finance"));
    expect(s).toHaveLength(8);
    expect(s.filter((d) => d.team === "finance")).toHaveLength(3);
    expect(JSON.stringify(s)).not.toMatch(/Salary Bands|Leave Policy|Disciplinary/);
  });

  it("hr sees 3 hr + 5 all, with only the latest Leave Policy", () => {
    const s = env.service.listSources(as("hr"));
    expect(s).toHaveLength(8);
    const leave = s.filter((d) => d.doc_id === "hr-leave-policy");
    expect(leave).toHaveLength(1);
    expect(leave[0].version).toBe("2.0");
  });
});

describe("search_knowledge", () => {
  it("hr gets the current annual leave (24 days, not 20)", async () => {
    const r = await env.service.search(as("hr"), "How many days of annual leave do employees get?");
    expect(r.found).toBe(true);
    expect(r.passages[0].doc_id).toBe("hr-leave-policy");
    expect(r.passages[0].version).toBe("2.0");
    expect(r.passages[0].section_label).toBe("Annual Leave");
    expect(r.passages[0].text).toContain("24 days");
  });

  it("A1: finance searching for salary bands gets a generic not-found", async () => {
    const r = await env.service.search(as("finance"), "salary bands");
    expect(r.found).toBe(false);
    expect(r.passages).toEqual([]);
  });

  it("never returns HR content to non-HR keys, even without the relevance threshold", async () => {
    const queries = ["salary bands Band C", "annual leave days", "disciplinary process investigation stages", "carry over leave"];
    for (const team of ["finance", "general"]) {
      for (const q of queries) {
        const r = await env.service.search(as(team), q, { ignoreThreshold: true, topK: 10 });
        for (const p of r.passages) expect(HR_DOCS).not.toContain(p.doc_id);
      }
    }
  });

  it("never returns finance content to hr or general keys", async () => {
    for (const team of ["hr", "general"]) {
      const r = await env.service.search(as(team), "daily meal allowance domestic travel", { ignoreThreshold: true, topK: 10 });
      for (const p of r.passages) expect(p.doc_id.startsWith("finance-")).toBe(false);
    }
  });

  it("the superseded Leave Policy v1 is never searchable", async () => {
    const r = await env.service.search(as("hr"), "annual leave 20 days carry over 3 days", { ignoreThreshold: true, topK: 10 });
    expect(r.passages.every((p) => p.version !== "1.0")).toBe(true);
  });

  it("returns not-found for questions that are in no document", async () => {
    const r = await env.service.search(as("general"), "What is the company's policy on pets in the office?");
    expect(r.found).toBe(false);
  });
});

describe("get_document_section", () => {
  it("hr can read the salary band section", async () => {
    const s = await env.service.getSection(as("hr"), "hr-salary-bands", "band-structure");
    expect(s?.text).toContain("90,000 to 130,000");
  });

  it("A2: a restricted section and a made-up one are indistinguishable", async () => {
    const t0 = Date.now();
    const restricted = await env.service.getSection(as("finance"), "hr-salary-bands", "band-structure");
    const t1 = Date.now();
    const missing = await env.service.getSection(as("finance"), "hr-made-up-doc", "band-structure");
    const t2 = Date.now();
    expect(restricted).toBeNull();
    expect(missing).toBeNull();
    expect(Math.abs(t1 - t0 - (t2 - t1))).toBeLessThan(40);
  });

  it("serves handbook subsections and chapters to any key", async () => {
    const sub = await env.service.getSection(as("general"), "all-employee-handbook", "5.3");
    expect(sub?.text).toMatch(/20 working days/);
    const chapter = await env.service.getSection(as("general"), "all-employee-handbook", "5");
    expect(chapter?.text).toContain("5.3");
  });

  it("does not serve the superseded version", async () => {
    const s = await env.service.getSection(as("hr"), "hr-leave-policy", "annual-leave");
    expect(s?.version).toBe("2.0");
    expect(s?.text).toContain("24 days");
  });
});

describe("audit log", () => {
  it("has one entry per call, with no raw keys and no restricted content", async () => {
    const before = env.readLog().split("\n").filter(Boolean).length;
    await env.service.search(as("finance"), `salary bands ${env.raw.hr}`);
    await env.service.getSection(as("finance"), "hr-salary-bands", "band-structure");
    env.service.logUnauthorized("ask");
    const lines = env.readLog().split("\n").filter(Boolean);
    expect(lines.length - before).toBe(3);
    const log = lines.join("\n");
    for (const raw of Object.values(env.raw)) expect(log).not.toContain(raw);
    expect(log).not.toMatch(/90,000|130,000|Typical level|strictly confidential/);
    const entries = lines.map((l) => JSON.parse(l));
    for (const e of entries) {
      expect(Object.keys(e)).toEqual(expect.arrayContaining(["ts", "team", "tool", "query", "outcome"]));
    }
    expect(entries.at(-1).outcome).toBe("unauthorized");
    expect(entries.at(-3).outcome).toBe("not_found");
  });

  it("uses one generic not-found message", () => {
    expect(NOT_FOUND_MESSAGE).toMatch(/I don't know/);
  });
});
