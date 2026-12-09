// Downloads the embedding and reranker models into MODEL_CACHE_DIR (used at Docker build time).
import { embedTexts } from "../src/retrieval/embed.js";
import { rerankScores } from "../src/retrieval/rerank.js";

await embedTexts(["warm up"], "query");
await rerankScores("warm up", ["warm up"]);
console.log("Models cached.");
