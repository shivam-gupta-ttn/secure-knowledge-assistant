import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import YAML from "yaml";

export interface ParsedDoc {
  file: string;
  doc_id: string;
  title: string;
  team: string;
  date: string;
  version: string;
  status: string;
  body: string;
}

// "failsafe" keeps every scalar as a string, so `version: 1.0` stays "1.0" (not the number 1).
const frontMatterOptions = {
  engines: {
    yaml: (s: string) => YAML.parse(s, { schema: "failsafe" }) as object,
  },
};

export function parseDocument(file: string): ParsedDoc {
  const raw = fs.readFileSync(file, "utf8");
  const { data, content } = matter(raw, frontMatterOptions);
  const required = ["title", "doc_id", "team", "date", "version"] as const;
  for (const key of required) {
    if (!data[key]) throw new Error(`${path.basename(file)}: missing front matter "${key}"`);
  }
  return {
    file: path.basename(file),
    doc_id: String(data.doc_id),
    title: String(data.title),
    team: String(data.team).toLowerCase(),
    date: String(data.date),
    version: String(data.version),
    status: String(data.status ?? "current"),
    body: content,
  };
}

export function parseDirectory(dir: string): ParsedDoc[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => parseDocument(path.join(dir, f)));
}
