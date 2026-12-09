import path from "node:path";
import { describe, expect, it } from "vitest";
import { chunkDocument, compareVersions, latestVersionFlags } from "../src/ingest/chunker.js";
import { parseDirectory } from "../src/ingest/parser.js";
import { config } from "../src/config.js";

const docs = parseDirectory(path.resolve(config.DOCS_DIR));

describe("ingest", () => {
  it("loads the 12 sample documents and never the answer key", () => {
    expect(docs).toHaveLength(12);
    expect(docs.some((d) => /test_questions/i.test(d.file))).toBe(false);
  });

  it("keeps versions as strings (1.0 stays '1.0')", () => {
    const v1 = docs.find((d) => d.file === "hr_leave_policy_v1.md")!;
    expect(v1.version).toBe("1.0");
  });

  it("marks only the latest Leave Policy as searchable", () => {
    const flags = latestVersionFlags(docs);
    const leave = docs.filter((d) => d.doc_id === "hr-leave-policy");
    expect(leave).toHaveLength(2);
    const searchable = leave.filter((d) => flags.get(d));
    expect(searchable.map((d) => d.version)).toEqual(["2.0"]);
  });

  it("compares dotted versions numerically", () => {
    expect(compareVersions("2.0", "1.4")).toBeGreaterThan(0);
    expect(compareVersions("1.10", "1.9")).toBeGreaterThan(0);
  });

  it("splits the handbook into numbered subsections with metadata", () => {
    const hb = docs.find((d) => d.doc_id === "all-employee-handbook")!;
    const { chunks, sections } = chunkDocument(hb, true, "subsection");
    const c = chunks.find((x) => x.section_id === "5.3")!;
    expect(c.section_label).toMatch(/^5\.3 /);
    expect(c.team).toBe("all");
    expect(c.version).toBe("4.0");
    expect(c.embed_text.startsWith("Employee Handbook 2026 > 5. Remote and Hybrid Working")).toBe(true);
    // chapter-level sections stay addressable for get_document_section
    expect(sections.some((s) => s.section_id === "5" && s.level === "chapter")).toBe(true);
  });

  it("chapter mode produces one chunk per chapter", () => {
    const hb = docs.find((d) => d.doc_id === "all-employee-handbook")!;
    const sub = chunkDocument(hb, true, "subsection").chunks.length;
    const chap = chunkDocument(hb, true, "chapter").chunks.length;
    expect(chap).toBe(27);
    expect(sub).toBeGreaterThan(chap * 3);
  });
});
