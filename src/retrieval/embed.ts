import path from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { config } from "../config.js";

env.cacheDir = path.resolve(config.MODEL_CACHE_DIR);

// bge models are trained with this prefix on the *query* side only.
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

type Extractor = (
  texts: string[],
  opts: { pooling: "cls" | "mean"; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;

let extractorPromise: Promise<Extractor> | null = null;

function getExtractor(model: string): Promise<Extractor> {
  if (!extractorPromise) {
    extractorPromise = pipeline("feature-extraction", model) as unknown as Promise<Extractor>;
  }
  return extractorPromise;
}

/** L2-normalised embeddings (so cosine similarity is a dot product). */
export async function embedTexts(
  texts: string[],
  kind: "passage" | "query",
  model: string = config.EMBED_MODEL,
): Promise<number[][]> {
  const extractor = await getExtractor(model);
  const input = kind === "query" ? texts.map((t) => QUERY_PREFIX + t) : texts;
  const out: number[][] = [];
  const batch = 16;
  for (let i = 0; i < input.length; i += batch) {
    const res = await extractor(input.slice(i, i + batch), { pooling: "cls", normalize: true });
    out.push(...res.tolist());
  }
  return out;
}

export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
