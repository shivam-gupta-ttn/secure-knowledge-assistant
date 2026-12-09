export type Team = string;

/** Document-level metadata kept on every section and chunk. */
export interface DocMeta {
  doc_id: string;
  title: string;
  team: Team;
  date: string;
  version: string;
  status: string;
  /** True only for the latest, non-superseded version of a doc_id. */
  searchable: boolean;
}

/** A retrievable/readable unit of a document (used by get_document_section). */
export interface Section extends DocMeta {
  section_id: string;
  section_title: string;
  /** Human readable label used in citations, e.g. "5.3 Working from another country". */
  section_label: string;
  chapter: string;
  level: "section" | "chapter" | "subsection";
  text: string;
}

/** An embedded unit of the index. */
export interface Chunk extends DocMeta {
  chunk_id: string;
  section_id: string;
  section_title: string;
  section_label: string;
  chapter: string;
  /** Raw section text shown to users and the LLM. */
  text: string;
  /** Text that was embedded (adds Document > Chapter > Section context). */
  embed_text: string;
  vector: number[];
}

export interface IndexFile {
  built_at: string;
  embed_model: string;
  chunk_mode: "subsection" | "chapter";
  sections: Section[];
  chunks: Chunk[];
}

export interface Passage {
  chunk_id: string;
  doc_id: string;
  title: string;
  section_id: string;
  section_label: string;
  version: string;
  date: string;
  text: string;
  score: number;
}
