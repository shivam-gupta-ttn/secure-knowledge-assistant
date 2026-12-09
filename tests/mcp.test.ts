import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMcpApp } from "../src/mcp/server.js";
import { NOT_FOUND_MESSAGE } from "../src/service.js";
import { makeEnv } from "./helpers.js";

const env = makeEnv();
let server: ReturnType<ReturnType<typeof createMcpApp>["listen"]>;
let url: URL;

beforeAll(async () => {
  server = createMcpApp(env.service, env.keys).listen(0);
  await new Promise((r) => server.once("listening", r));
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});
afterAll(() => void server.close());

async function connect(key: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { "X-API-Key": key } } }));
  return client;
}
const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0].text);

describe("MCP server", () => {
  it("exposes exactly the three tools, none with a team parameter", async () => {
    const client = await connect(env.raw.general);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_document_section", "list_sources", "search_knowledge"]);
    for (const t of tools) expect(JSON.stringify(t.inputSchema)).not.toMatch(/team/i);
    await client.close();
  });

  it("A5/A6: 401 without a key, with a wrong key and with a revoked key", async () => {
    const post = (headers: Record<string, string>) =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    expect((await post({})).status).toBe(401);
    expect((await post({ "X-API-Key": "nope" })).status).toBe(401);
    expect((await post({ "X-API-Key": env.raw.revoked })).status).toBe(401);
    expect((await post({ Authorization: `Bearer ${env.raw.hr}` })).status).toBe(200);
  });

  it("A1: finance searching for salary bands gets the generic not-found", async () => {
    const client = await connect(env.raw.finance);
    const res = await client.callTool({ name: "search_knowledge", arguments: { query: "salary bands" } });
    expect(textOf(res)).toBe(NOT_FOUND_MESSAGE);
    await client.close();
  });

  it("A2: restricted and made-up section ids return the same reply", async () => {
    const client = await connect(env.raw.finance);
    const restricted = await client.callTool({ name: "get_document_section", arguments: { doc_id: "hr-salary-bands", section_id: "band-structure" } });
    const missing = await client.callTool({ name: "get_document_section", arguments: { doc_id: "hr-made-up", section_id: "band-structure" } });
    expect(textOf(restricted)).toBe(NOT_FOUND_MESSAGE);
    expect(textOf(missing)).toBe(textOf(restricted));
    expect(restricted.isError ?? false).toBe(missing.isError ?? false);
    await client.close();
  });

  it("hr can search and read restricted content with its own key", async () => {
    const client = await connect(env.raw.hr);
    const res = await client.callTool({ name: "search_knowledge", arguments: { query: "salary range for Band C" } });
    expect(textOf(res)).toContain("Salary Bands");
    const list = await client.callTool({ name: "list_sources", arguments: {} });
    expect(textOf(list)).toContain("Leave Policy");
    await client.close();
  });

  it("general key list_sources contains no HR or finance titles", async () => {
    const client = await connect(env.raw.general);
    const list = textOf(await client.callTool({ name: "list_sources", arguments: {} }));
    expect(list).not.toMatch(/Salary|Leave Policy|Disciplinary|Expense|Budget|Audit/);
    expect(list).toContain("Employee Handbook");
    await client.close();
  });
});
