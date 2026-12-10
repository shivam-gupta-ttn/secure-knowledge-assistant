import { askAgent, buildGraph } from "./agent/graph.js";
import { createApiApp } from "./api.js";
import { config } from "./config.js";
import { mountDemo } from "./demo/demoRoutes.js";
import { KeyStore } from "./security/keys.js";
import { KnowledgeService } from "./service.js";

if (!config.LLM_API_KEY) {
  console.warn("WARNING: LLM_API_KEY is not set; POST /ask will return 503 until it is configured.");
}

const service = new KnowledgeService();
const keys = new KeyStore(config.KEYS_PATH);
const graph = buildGraph(service);

const app = createApiApp(service, keys, (principal, question) => askAgent(graph, principal, question));
if (config.DEMO_UI === "1") {
  mountDemo(app);
  console.warn("DEMO_UI=1: demo chat page enabled at / (demo keys are usable through it; for demos only).");
}

app.listen(config.API_PORT, () => console.log(`API listening on :${config.API_PORT} (POST /ask)`));
