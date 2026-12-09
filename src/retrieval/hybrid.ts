import fs from "node:fs";
import { config } from "../config.js";
import type { Chunk, IndexFile, Passage } from "../types.js";
import { bm25Rank, tokenize } from "./bm25.js";
import { dot, embedTexts } from "./embed.js";
import { rerankScores } from "./rerank.js";

export function loadIndex(indexPath: string = config.INDEX_PATH): IndexFile {
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Index not found at ${indexPath}. Run "npm run ingest" first.`);
  }
  return JSON.parse(fs.readFileSync(indexPath, "utf8")) as IndexFile;
}

/** Reciprocal rank fusion of several ranked id lists. */
export function rrf(lists: string[][], k = 60): Map<string, number> {
  const fused = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => fused.set(id, (fused.get(id) ?? 0) + 1 / (k + rank + 1)));
  }
  return fused;
}

export function toPassage(c: Chunk, score: number): Passage {
  return {
    chunk_id: c.chunk_id,
    doc_id: c.doc_id,
    title: c.title,
    section_id: c.section_id,
    section_label: c.section_label,
    version: c.version,
    date: c.date,
    text: c.text,
    score,
  };
}

export interface SearchOptions {
  candidates?: number;
  topK?: number;
}

/**
 * Hybrid retriever: dense (bge) + BM25, fused with RRF, reranked with a cross-encoder.
 * `isVisible` is applied to the candidate set *before* any scoring, so restricted chunks
 * never take part in ranking, statistics or reranking.
 */
export class HybridRetriever {
  private tokenCache = new Map<string, string[]>();

  constructor(private readonly index: IndexFile) {}

  private tokens(c: Chunk): string[] {
    let t = this.tokenCache.get(c.chunk_id);
    if (!t) {
      t = tokenize(`${c.section_label} ${c.text}`);
      this.tokenCache.set(c.chunk_id, t);
    }
    return t;
  }

  async search(
    query: string,
    isVisible: (c: Chunk) => boolean,
    opts: SearchOptions = {},
  ): Promise<Passage[]> {
    const n = opts.candidates ?? config.CANDIDATES;
    const topK = opts.topK ?? config.TOP_K;
    const pool = this.index.chunks.filter(isVisible);
    if (pool.length === 0 || !query.trim()) return [];

    const [qVec] = await embedTexts([query], "query");
    const dense = pool
      .map((c) => ({ id: c.chunk_id, score: dot(qVec, c.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n)
      .map((x) => x.id);
    const lexical = bm25Rank(
      tokenize(query),
      pool.map((c) => ({ id: c.chunk_id, tokens: this.tokens(c) })),
    )
      .slice(0, n)
      .map((x) => x.id);

    const fused = [...rrf([dense, lexical]).entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([id]) => id);
    const byId = new Map(pool.map((c) => [c.chunk_id, c]));
    const candidates = fused.map((id) => byId.get(id)!).filter(Boolean);

    const scores = await rerankScores(
      query,
      candidates.map((c) => c.embed_text),
    );
    return candidates
      .map((c, i) => toPassage(c, scores[i]))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
