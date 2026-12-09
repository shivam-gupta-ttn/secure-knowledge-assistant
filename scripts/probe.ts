// Dev helper: print retrieval results for a team. Usage: tsx scripts/probe.ts <team> "<query>"
import { loadIndex, HybridRetriever } from "../src/retrieval/hybrid.js";
import { accessFilter } from "../src/security/acl.js";

const [team = "general", ...rest] = process.argv.slice(2);
const query = rest.join(" ");
const retriever = new HybridRetriever(loadIndex());
const res = await retriever.search(query, accessFilter(team));
for (const p of res) {
  console.log(p.score.toFixed(2).padStart(7), p.title, "|", p.section_label, "| v" + p.version);
}
