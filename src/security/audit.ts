import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

export type Outcome = "ok" | "not_found" | "unauthorized" | "error";

export interface AuditEntry {
  team: string;
  keyId: string;
  tool: string;
  query: string;
  outcome: Outcome;
  resultCount: number;
  latencyMs?: number;
}

const MAX_QUERY_CHARS = 500;
// Raw keys use the "ska_" prefix; redact anything that looks like one if a user pastes it.
const KEY_PATTERN = /\bska_[A-Za-z0-9_-]{16,}\b/g;
const BEARER_PATTERN = /\bBearer\s+\S+/gi;

export function sanitizeQuery(q: string): string {
  return q
    .replace(KEY_PATTERN, "[redacted-key]")
    .replace(BEARER_PATTERN, "Bearer [redacted]")
    .replace(/[\r\n]+/g, " ")
    .slice(0, MAX_QUERY_CHARS);
}

/**
 * Append-only JSON-lines audit log. Records time, team, tool, query and outcome.
 * It never stores raw API keys (only the key id) and never stores document content.
 */
export class AuditLog {
  constructor(private readonly file: string = config.AUDIT_LOG_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }

  log(entry: AuditEntry): void {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      team: entry.team,
      key_id: entry.keyId,
      tool: entry.tool,
      query: sanitizeQuery(entry.query),
      outcome: entry.outcome,
      result_count: entry.resultCount,
      latency_ms: entry.latencyMs,
    });
    fs.appendFileSync(this.file, line + "\n");
  }
}
