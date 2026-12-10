import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// Load .env (if present) without adding a dependency. Real environment variables win.
const envFile = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // ignore malformed .env; validation below reports missing values
  }
}

const schema = z.object({
  DOCS_DIR: z.string().default("data/docs"),
  INDEX_PATH: z.string().default("data/index.json"),
  KEYS_PATH: z.string().default("runtime/keys.json"),
  AUDIT_LOG_PATH: z.string().default("runtime/audit.log"),
  MODEL_CACHE_DIR: z.string().default("data/models"),
  CHUNK_MODE: z.enum(["subsection", "chapter"]).default("subsection"),

  EMBED_MODEL: z.string().default("Xenova/bge-small-en-v1.5"),
  RERANK_MODEL: z.string().default("Xenova/ms-marco-MiniLM-L-6-v2"),
  // Cross-encoder logit below which a passage is treated as "not relevant".
  RERANK_THRESHOLD: z.coerce.number().default(1),
  CANDIDATES: z.coerce.number().int().positive().default(20),
  TOP_K: z.coerce.number().int().positive().default(5),

  LLM_BASE_URL: z.string().default("https://api.groq.com/openai/v1"),
  LLM_API_KEY: z.string().default(""),
  LLM_MODEL: z.string().default("openai/gpt-oss-120b"),
  LLM_FAST_MODEL: z.string().default("openai/gpt-oss-20b"),
  // Optional (reasoning models such as gpt-oss): "low" | "medium" | "high". Empty = not sent.
  LLM_REASONING_EFFORT: z.string().default(""),
  // How many times to wait out provider rate limits (429) before giving up.
  LLM_RATE_LIMIT_RETRIES: z.coerce.number().int().default(8),

  API_PORT: z.coerce.number().int().default(8000),
  MCP_PORT: z.coerce.number().int().default(8001),
  MAX_QUESTION_CHARS: z.coerce.number().int().default(1000),

  // Demo chat page (off by default). When "1", the API also serves the page and /demo/* routes,
  // which look up demo keys server-side so the browser never sees them.
  DEMO_UI: z.enum(["0", "1"]).default("0"),
  DEMO_KEYS_FILE: z.string().default("runtime/keys.local.txt"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}

export const config: Config = loadConfig();

/** Single canonical reply for "missing", "restricted" and "irrelevant" alike. */
export const NOT_FOUND_MESSAGE =
  "I don't know. I couldn't find this in the documents available to you.";
