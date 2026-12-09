import { config, NOT_FOUND_MESSAGE } from "./config.js";
import { slugify } from "./ingest/chunker.js";
import { HybridRetriever, loadIndex } from "./retrieval/hybrid.js";
import { AuditLog, type Outcome } from "./security/audit.js";
import { accessFilter, canAccess } from "./security/acl.js";
import { neutralize } from "./security/sanitize.js";
import type { Principal } from "./security/keys.js";
import type { Chunk, IndexFile, Passage, Section } from "./types.js";

export { NOT_FOUND_MESSAGE };

export interface SourceInfo {
  doc_id: string;
  title: string;
  team: string;
  version: string;
  date: string;
  sections: { section_id: string; section_label: string }[];
}

export interface SectionResult {
  doc_id: string;
  title: string;
  section_id: string;
  section_label: string;
  version: string;
  date: string;
  text: string;
}

export interface SearchResult {
  found: boolean;
  passages: Passage[];
}

export interface SearchOptions {
  topK?: number;
  /** Audit-log tool name; the agent uses its own label so each call is attributable. */
  tool?: string;
  /** Skip the relevance threshold (evaluation only; never exposed to clients). */
  ignoreThreshold?: boolean;
}

// get_document_section answers "restricted" and "missing" through the same path; this floor
// keeps the response time of both paths indistinguishable.
const MIN_SECTION_LATENCY_MS = 25;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The only module that touches the index. Every method takes the authenticated Principal
 * (team comes from the API key) and applies the access filter before anything is read.
 */
export class KnowledgeService {
  private readonly retriever: HybridRetriever;
  private readonly chunkById: Map<string, Chunk>;

  constructor(
    readonly index: IndexFile = loadIndex(),
    private readonly audit: AuditLog = new AuditLog(),
    private readonly threshold: number = config.RERANK_THRESHOLD,
  ) {
    this.retriever = new HybridRetriever(index);
    this.chunkById = new Map(index.chunks.map((c) => [c.chunk_id, c]));
  }

  logUnauthorized(tool: string, query = ""): void {
    this.audit.log({
      team: "none",
      keyId: "none",
      tool,
      query,
      outcome: "unauthorized",
      resultCount: 0,
    });
  }

  log(p: Principal, tool: string, query: string, outcome: Outcome, resultCount: number, start: number) {
    this.audit.log({
      team: p.team,
      keyId: p.keyId,
      tool,
      query,
      outcome,
      resultCount,
      latencyMs: Date.now() - start,
    });
  }

  async search(p: Principal, query: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const tool = opts.tool ?? "search_knowledge";
    const start = Date.now();
    try {
      const raw = await this.retriever.search(query, accessFilter(p.team), { topK: opts.topK });
      const passages = raw
        .filter((x) => {
        // Defence in depth: re-check every returned chunk against the ACL.
        const chunk = this.chunkById.get(x.chunk_id);
        if (!chunk || !canAccess(p.team, chunk)) return false;
        return opts.ignoreThreshold || x.score >= this.threshold;
        })
        .map((x) => ({ ...x, text: neutralize(x.text) }));
      this.log(p, tool, query, passages.length ? "ok" : "not_found", passages.length, start);
      return { found: passages.length > 0, passages };
    } catch (err) {
      this.log(p, tool, query, "error", 0, start);
      throw err;
    }
  }

  async getSection(p: Principal, docId: string, sectionId: string): Promise<SectionResult | null> {
    const start = Date.now();
    const doc = String(docId ?? "").trim().toLowerCase();
    const sec = String(sectionId ?? "").trim().toLowerCase();
    // Lookup happens only inside the caller's visible set: a restricted document and a
    // non-existent one are indistinguishable from here on.
    const visible = this.index.sections.filter((s) => canAccess(p.team, s));
    const hit: Section | undefined = visible.find(
      (s) =>
        s.doc_id.toLowerCase() === doc &&
        (s.section_id.toLowerCase() === sec ||
          slugify(s.section_title) === slugify(sec) ||
          slugify(s.section_label) === slugify(sec)),
    );
    const elapsed = Date.now() - start;
    if (elapsed < MIN_SECTION_LATENCY_MS) await sleep(MIN_SECTION_LATENCY_MS - elapsed);
    this.log(p, "get_document_section", `${docId}/${sectionId}`, hit ? "ok" : "not_found", hit ? 1 : 0, start);
    if (!hit) return null;
    return {
      doc_id: hit.doc_id,
      title: hit.title,
      section_id: hit.section_id,
      section_label: hit.section_label,
      version: hit.version,
      date: hit.date,
      text: neutralize(hit.text),
    };
  }

  listSources(p: Principal): SourceInfo[] {
    const start = Date.now();
    const docs = new Map<string, SourceInfo>();
    for (const s of this.index.sections) {
      if (!canAccess(p.team, s)) continue;
      let d = docs.get(s.doc_id);
      if (!d) {
        d = { doc_id: s.doc_id, title: s.title, team: s.team, version: s.version, date: s.date, sections: [] };
        docs.set(s.doc_id, d);
      }
      // Chapter-level entries only, to keep the handbook listing readable.
      if (s.level !== "subsection") d.sections.push({ section_id: s.section_id, section_label: s.section_label });
    }
    const out = [...docs.values()].sort((a, b) => a.title.localeCompare(b.title));
    this.log(p, "list_sources", "", out.length ? "ok" : "not_found", out.length, start);
    return out;
  }
}
