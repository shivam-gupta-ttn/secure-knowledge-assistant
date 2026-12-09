import type { Chunk, DocMeta, Section } from "../types.js";
import type { ParsedDoc } from "./parser.js";

export type ChunkMode = "subsection" | "chapter";

interface Block {
  heading: string;
  content: string;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Compare dotted versions numerically: "2.0" > "1.4". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Split markdown into blocks at headings of exactly `level` (ignores fenced code). */
function splitAtLevel(text: string, level: number): { preamble: string; blocks: Block[] } {
  const marker = "#".repeat(level) + " ";
  const lines = text.split("\n");
  const preamble: string[] = [];
  const blocks: Block[] = [];
  let current: { heading: string; lines: string[] } | null = null;
  let inFence = false;
  for (const line of lines) {
    if (line.trimStart().startsWith("```")) inFence = !inFence;
    if (!inFence && line.startsWith(marker)) {
      if (current) blocks.push({ heading: current.heading, content: current.lines.join("\n").trim() });
      current = { heading: line.slice(marker.length).trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  if (current) blocks.push({ heading: current.heading, content: current.lines.join("\n").trim() });
  return { preamble: preamble.join("\n"), blocks };
}

function chapterInfo(heading: string): { id: string; title: string; label: string } {
  const m = heading.match(/^(\d+)\.\s+(.*)$/);
  if (m) return { id: m[1], title: m[2], label: `${m[1]}. ${m[2]}` };
  return { id: slugify(heading), title: heading, label: heading };
}

function subsectionInfo(heading: string): { id: string; title: string; label: string } {
  const m = heading.match(/^(\d+(?:\.\d+)+)\s+(.*)$/);
  if (m) return { id: m[1], title: m[2], label: `${m[1]} ${m[2]}` };
  return { id: slugify(heading), title: heading, label: heading };
}

function metaOf(doc: ParsedDoc, searchable: boolean): DocMeta {
  return {
    doc_id: doc.doc_id,
    title: doc.title,
    team: doc.team,
    date: doc.date,
    version: doc.version,
    status: doc.status,
    searchable,
  };
}

/** Mark only the highest, non-superseded version of each doc_id as searchable. */
export function latestVersionFlags(docs: ParsedDoc[]): Map<ParsedDoc, boolean> {
  const best = new Map<string, ParsedDoc>();
  for (const d of docs) {
    if (/^superseded/i.test(d.status)) continue;
    const cur = best.get(d.doc_id);
    if (!cur || compareVersions(d.version, cur.version) > 0) best.set(d.doc_id, d);
  }
  return new Map(docs.map((d) => [d, best.get(d.doc_id) === d]));
}

export interface ChunkedDoc {
  sections: Section[];
  chunks: Omit<Chunk, "vector">[];
}

export function chunkDocument(doc: ParsedDoc, searchable: boolean, mode: ChunkMode): ChunkedDoc {
  const meta = metaOf(doc, searchable);
  const sections: Section[] = [];
  const chunks: Omit<Chunk, "vector">[] = [];
  const idPrefix = `${doc.doc_id}@${doc.version}`;

  const addChunk = (
    sectionId: string,
    title: string,
    label: string,
    chapter: string,
    text: string,
  ) => {
    if (!text.trim()) return;
    chunks.push({
      ...meta,
      chunk_id: `${idPrefix}#${sectionId}`,
      section_id: sectionId,
      section_title: title,
      section_label: label,
      chapter,
      text,
      embed_text: `${doc.title} > ${chapter} > ${label}\n${text}`,
    });
  };

  const { blocks } = splitAtLevel(doc.body, 2);
  for (const block of blocks) {
    const chap = chapterInfo(block.heading);
    const { preamble, blocks: subs } = splitAtLevel(block.content, 3);

    if (subs.length === 0) {
      // Simple document section (or a chapter without numbered subsections).
      sections.push({
        ...meta,
        section_id: chap.id,
        section_title: chap.title,
        section_label: chap.label,
        chapter: chap.label,
        level: "section",
        text: block.content,
      });
      addChunk(chap.id, chap.title, chap.label, chap.label, block.content);
      continue;
    }

    // Chapter-level section: full chapter text (headings of subsections kept for context).
    const fullChapter = [preamble.trim(), ...subs.map((s) => `### ${s.heading}\n${s.content}`)]
      .filter(Boolean)
      .join("\n\n");
    sections.push({
      ...meta,
      section_id: chap.id,
      section_title: chap.title,
      section_label: chap.label,
      chapter: chap.label,
      level: "chapter",
      text: fullChapter,
    });

    const subSections = subs.map((s) => ({ s, info: subsectionInfo(s.heading) }));
    for (const { s, info } of subSections) {
      sections.push({
        ...meta,
        section_id: info.id,
        section_title: info.title,
        section_label: info.label,
        chapter: chap.label,
        level: "subsection",
        text: s.content,
      });
    }

    if (mode === "chapter") {
      addChunk(chap.id, chap.title, chap.label, chap.label, fullChapter);
    } else {
      if (preamble.trim()) addChunk(chap.id, chap.title, chap.label, chap.label, preamble.trim());
      for (const { s, info } of subSections) {
        addChunk(info.id, info.title, info.label, chap.label, s.content);
      }
    }
  }
  return { sections, chunks };
}
