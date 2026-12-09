import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askAgent, buildGraph } from "../src/agent/graph.js";
import { OpenAiCompatLlm, rateLimitWaitMs } from "../src/agent/llm.js";
import { createApiApp } from "../src/api.js";
import { NOT_FOUND_MESSAGE } from "../src/service.js";
import { makeEnv } from "./helpers.js";

/** Local OpenAI-compatible server standing in for Groq: verifies the real wire path end to end. */
const seen: { auth?: string; model?: string; responseFormat?: unknown }[] = [];
let server: http.Server;
let baseURL: string;

function reply(system: string, user: string): object {
  if (system.startsWith("You route")) return { route: "knowledge" };
  if (system.startsWith("You check")) return { relevant: /24 days/.test(user), useful: [1] };
  if (system.startsWith("You rewrite")) return { query: "annual leave entitlement" };
  return /24 days/.test(user)
    ? { answerable: true, answer: "Employees get 24 days of paid annual leave.", citations: [1] }
    : { answerable: false, answer: "", citations: [] };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body);
      seen.push({ auth: req.headers.authorization, model: j.model, responseFormat: j.response_format });
      const [sys, usr] = [j.messages[0].content as string, j.messages[1].content as string];
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          id: "x", object: "chat.completion", created: 0, model: j.model,
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reply(sys, usr)) } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => void server.close());

describe("OpenAI-compatible LLM wiring (mock server)", () => {
  const env = makeEnv();

  it("POST /ask runs the full graph over HTTP and returns an answer with a citation", async () => {
    const llm = new OpenAiCompatLlm({ baseURL, apiKey: "test-key", model: "big", fastModel: "small" });
    const graph = buildGraph(env.service, llm);
    const app = createApiApp(env.service, env.keys, (p, q) => askAgent(graph, p, q));
    const res = await request(app).post("/ask").set("X-API-Key", env.raw.hr).send({ question: "How many days of annual leave do employees get?" });
    expect(res.status).toBe(200);
    expect(res.body.found).toBe(true);
    expect(res.body.answer).toContain("24 days");
    expect(res.body.citations[0]).toMatchObject({ doc_id: "hr-leave-policy", section: "Annual Leave", version: "2.0" });
    expect(seen.every((s) => s.auth === "Bearer test-key")).toBe(true);
    expect(seen.every((s) => JSON.stringify(s.responseFormat) === JSON.stringify({ type: "json_object" }))).toBe(true);
    expect(seen.map((s) => s.model)).toEqual(["small", "small", "big"]);
  });

  it("the same question from a general key gets the canonical refusal", async () => {
    const llm = new OpenAiCompatLlm({ baseURL, apiKey: "test-key", model: "big", fastModel: "small" });
    const graph = buildGraph(env.service, llm);
    const res = await askAgent(graph, { team: "general", keyId: "g" }, "How many days of annual leave do employees get?");
    expect(res.answer).toBe(NOT_FOUND_MESSAGE);
    expect(res.found).toBe(false);
  });

  it("reports a missing LLM key as a 503 from /ask, not as a refusal", async () => {
    const llm = new OpenAiCompatLlm({ baseURL, apiKey: "", model: "big", fastModel: "small" });
    const graph = buildGraph(env.service, llm);
    const app = createApiApp(env.service, env.keys, (p, q) => askAgent(graph, p, q));
    const res = await request(app).post("/ask").set("X-API-Key", env.raw.hr).send({ question: "anything" });
    expect(res.status).toBe(503);
  });
});

describe("rate limit handling", () => {
  it("parses the provider's retry hint and ignores other errors", () => {
    const e = (m: string) => new Error(`429 Rate limit reached ... Please try again in ${m}. Need more tokens?`);
    expect(rateLimitWaitMs(e("2s"))).toBe(2750);
    expect(rateLimitWaitMs(e("60ms"))).toBe(1500);
    expect(rateLimitWaitMs(e("1m"))).toBe(60_750);
    expect(rateLimitWaitMs(new Error("404 model not found"))).toBeNull();
  });
});
