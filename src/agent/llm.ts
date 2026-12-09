import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ChatOpenAI } from "@langchain/openai";
import type { ZodType } from "zod";
import { config } from "../config.js";

export type ModelKind = "fast" | "main";

/** Minimal LLM surface the agent needs; tests and the eval harness can swap it. */
export interface LlmClient {
  json<T>(kind: ModelKind, system: string, user: string, schema: ZodType<T>): Promise<T>;
}

export class LlmUnavailableError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Milliseconds to wait if `err` is a provider rate limit (429), parsed from "try again in 1.2s". */
export function rateLimitWaitMs(err: unknown): number | null {
  const msg = String((err as Error)?.message ?? err);
  const status = (err as { status?: number })?.status;
  if (status !== 429 && !/\b429\b|rate limit/i.test(msg)) return null;
  const m = msg.match(/try again in\s+([\d.]+)\s*(ms|s|m)\b/i);
  const unit = m?.[2].toLowerCase();
  const raw = m ? parseFloat(m[1]) * (unit === "ms" ? 1 : unit === "m" ? 60_000 : 1000) : 5000;
  return Math.min(Math.max(raw + 750, 1500), 65_000);
}

function extractJson(raw: string): unknown {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("no JSON object in model output");
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * OpenAI-compatible chat client (Groq by default; Gemini, OpenRouter and Ollama work by
 * changing LLM_BASE_URL / LLM_MODEL). Responses are requested in JSON mode and validated
 * with zod. An optional on-disk cache (LLM_CACHE_DIR) makes evaluation reruns cheap.
 */
export interface LlmOptions {
  cacheDir?: string;
  baseURL?: string;
  apiKey?: string;
  model?: string;
  fastModel?: string;
}

export class OpenAiCompatLlm implements LlmClient {
  private models = new Map<ModelKind, ChatOpenAI>();
  private readonly cacheDir: string | undefined;
  private readonly baseURL: string;
  private readonly apiKey: string;
  private readonly names: Record<ModelKind, string>;

  /** A string argument is treated as the cache directory (used by the eval harness). */
  constructor(opts: LlmOptions | string = {}) {
    const o: LlmOptions = typeof opts === "string" ? { cacheDir: opts } : opts;
    this.cacheDir = o.cacheDir ?? process.env.LLM_CACHE_DIR;
    this.baseURL = o.baseURL ?? config.LLM_BASE_URL;
    this.apiKey = o.apiKey ?? config.LLM_API_KEY;
    this.names = { main: o.model ?? config.LLM_MODEL, fast: o.fastModel ?? config.LLM_FAST_MODEL };
    if (this.cacheDir) fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  private model(kind: ModelKind): ChatOpenAI {
    let m = this.models.get(kind);
    if (!m) {
      if (!this.apiKey) throw new LlmUnavailableError("LLM_API_KEY is not configured");
      m = new ChatOpenAI({
        model: this.names[kind],
        apiKey: this.apiKey,
        temperature: 0,
        maxRetries: 2,
        timeout: 60_000,
        configuration: { baseURL: this.baseURL },
        modelKwargs: {
          response_format: { type: "json_object" },
          ...(config.LLM_REASONING_EFFORT ? { reasoning_effort: config.LLM_REASONING_EFFORT } : {}),
        },
      });
      this.models.set(kind, m);
    }
    return m;
  }

  async json<T>(kind: ModelKind, system: string, user: string, schema: ZodType<T>): Promise<T> {
    const modelName = this.names[kind];
    const cacheFile = this.cacheDir
      ? path.join(
          this.cacheDir,
          crypto.createHash("sha256").update(`${modelName}\n${system}\n${user}`).digest("hex") + ".json",
        )
      : undefined;
    if (cacheFile && fs.existsSync(cacheFile)) {
      return schema.parse(JSON.parse(fs.readFileSync(cacheFile, "utf8")));
    }

    let lastErr: unknown;
    let rateLimited = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.model(kind).invoke([
          { role: "system", content: system },
          { role: "user", content: user },
        ]);
        const content = typeof res.content === "string" ? res.content : JSON.stringify(res.content);
        const parsed = schema.parse(extractJson(content));
        if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(parsed));
        return parsed;
      } catch (err) {
        lastErr = err;
        if (err instanceof LlmUnavailableError) throw err;
        const wait = rateLimitWaitMs(err);
        if (wait !== null && rateLimited < config.LLM_RATE_LIMIT_RETRIES) {
          // Free tiers throttle per minute: wait it out without using up a parse attempt.
          rateLimited++;
          attempt--;
          await sleep(wait);
        }
      }
    }
    throw new LlmUnavailableError(`LLM call failed: ${(lastErr as Error)?.message ?? lastErr}`);
  }
}
