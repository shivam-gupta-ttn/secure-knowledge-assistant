import path from "node:path";
import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  env,
} from "@huggingface/transformers";
import { config } from "../config.js";

env.cacheDir = path.resolve(config.MODEL_CACHE_DIR);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loaded = { tokenizer: any; model: any };
let loading: Promise<Loaded> | null = null;

function load(): Promise<Loaded> {
  if (!loading) {
    loading = (async () => ({
      tokenizer: await AutoTokenizer.from_pretrained(config.RERANK_MODEL),
      model: await AutoModelForSequenceClassification.from_pretrained(config.RERANK_MODEL),
    }))();
  }
  return loading;
}

/** Cross-encoder relevance logits (higher = more relevant), one per passage. */
export async function rerankScores(query: string, passages: string[]): Promise<number[]> {
  if (passages.length === 0) return [];
  const { tokenizer, model } = await load();
  const scores: number[] = [];
  const batch = 8;
  for (let i = 0; i < passages.length; i += batch) {
    const slice = passages.slice(i, i + batch);
    const inputs = tokenizer(new Array(slice.length).fill(query), {
      text_pair: slice,
      padding: true,
      truncation: true,
      max_length: 512,
    });
    const { logits } = await model(inputs);
    scores.push(...Array.from(logits.data as Float32Array).slice(0, slice.length));
  }
  return scores;
}
