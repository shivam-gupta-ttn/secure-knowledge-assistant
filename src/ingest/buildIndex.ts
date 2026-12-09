import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { embedTexts } from "../retrieval/embed.js";
import type { Chunk, IndexFile } from "../types.js";
import { chunkDocument, latestVersionFlags, type ChunkMode } from "./chunker.js";
import { parseDirectory } from "./parser.js";

export interface BuildOptions {
  docsDir?: string;
  indexPath?: string;
  mode?: ChunkMode;
  /** Suppress the summary log line. */
  quiet?: boolean;
}

export async function buildIndex(opts: BuildOptions = {}): Promise<IndexFile> {
  const docsDir = opts.docsDir ?? config.DOCS_DIR;
  const indexPath = opts.indexPath ?? config.INDEX_PATH;
  const mode = opts.mode ?? config.CHUNK_MODE;

  const docs = parseDirectory(docsDir);
  const flags = latestVersionFlags(docs);

  const sections: IndexFile["sections"] = [];
  const rawChunks: Omit<Chunk, "vector">[] = [];
  for (const doc of docs) {
    const searchable = flags.get(doc) ?? false;
    const { sections: s, chunks: c } = chunkDocument(doc, searchable, mode);
    sections.push(...s);
    // Superseded versions are never embedded or indexed for search.
    if (searchable) rawChunks.push(...c);
  }

  // Only searchable sections are kept: get_document_section must not expose old versions either.
  const searchableSections = sections.filter((s) => s.searchable);

  const vectors = await embedTexts(
    rawChunks.map((c) => c.embed_text),
    "passage",
  );
  const chunks: Chunk[] = rawChunks.map((c, i) => ({ ...c, vector: vectors[i] }));

  const index: IndexFile = {
    built_at: new Date().toISOString(),
    embed_model: config.EMBED_MODEL,
    chunk_mode: mode,
    sections: searchableSections,
    chunks,
  };
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(indexPath, JSON.stringify(index));
  if (!opts.quiet) {
    console.log(
      `Indexed ${docs.length} files -> ${new Set(chunks.map((c) => c.doc_id)).size} searchable docs, ` +
        `${chunks.length} chunks (${mode}) -> ${indexPath}`,
    );
  }
  return index;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  buildIndex().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
