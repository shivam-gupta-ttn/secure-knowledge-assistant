import { config } from "../config.js";
import { KeyStore } from "../security/keys.js";
import { KnowledgeService } from "../service.js";
import { createMcpApp } from "./server.js";

const service = new KnowledgeService();
const keys = new KeyStore(config.KEYS_PATH);
createMcpApp(service, keys).listen(config.MCP_PORT, () => {
  console.log(`MCP server listening on :${config.MCP_PORT} (POST /mcp)`);
});
