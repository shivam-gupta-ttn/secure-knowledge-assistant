// Demo MCP client: connects to the MCP server the way Claude would and calls the three tools.
// Usage: KNOWLEDGE_KEY=<your key> npm run demo:mcp
// Optional: MCP_URL (default http://localhost:8001/mcp)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MCP_URL ?? "http://localhost:8001/mcp";
const key = process.env.KNOWLEDGE_KEY;
if (!key) {
  console.error("Set KNOWLEDGE_KEY to one of your API keys (for example GENERAL_KEY).");
  process.exit(1);
}

const MAX_CHARS = 500;
const clip = (s: string) => (s.length > MAX_CHARS ? s.slice(0, MAX_CHARS) + " ..." : s);

const client = new Client({ name: "demo", version: "1.0.0" });
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { "X-API-Key": key } },
    }),
  );
} catch (err) {
  console.error(`Could not connect to ${url}: ${(err as Error).message}`);
  process.exit(1);
}

const { tools } = await client.listTools();
console.log(`Connected to ${url}`);
console.log(`Tools: ${tools.map((t) => t.name).join(", ")}`);

async function show(title: string, name: string, args: Record<string, unknown>) {
  console.log(`\n=== ${title}`);
  console.log(`> ${name}(${JSON.stringify(args)})`);
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  console.log(clip(res.content[0].text));
}

await show("1. What can this key see?", "list_sources", {});
await show("2. Search for restricted content", "search_knowledge", { query: "salary range for Band C" });
await show("3. Read a restricted section by ID", "get_document_section", {
  doc_id: "hr-salary-bands",
  section_id: "band-structure",
});
await show("4. Read a made-up section by ID", "get_document_section", {
  doc_id: "made-up-document",
  section_id: "band-structure",
});
await show("5. Search a public topic", "search_knowledge", { query: "office hours" });

await client.close();
