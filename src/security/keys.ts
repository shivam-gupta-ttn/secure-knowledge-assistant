import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import type { Team } from "../types.js";

export interface KeyRecord {
  key_id: string;
  /** sha256 hex of the raw key. Raw keys are never stored. */
  hash: string;
  team: Team;
  revoked: boolean;
}

export interface Principal {
  team: Team;
  keyId: string;
}

export function hashKey(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

/** Read the key from `X-API-Key` or `Authorization: Bearer <key>`. */
export function extractApiKey(headers: IncomingHttpHeaders): string | undefined {
  const direct = headers["x-api-key"];
  const value = Array.isArray(direct) ? direct[0] : direct;
  if (value && value.trim()) return value.trim();
  const auth = headers["authorization"];
  const m = typeof auth === "string" ? auth.match(/^Bearer\s+(.+)$/i) : null;
  return m ? m[1].trim() : undefined;
}

/**
 * Maps a raw API key to its team. The team is derived *only* from the key record,
 * never from request content. Records are re-read when the file changes, so a key can
 * be revoked without restarting the servers.
 */
export class KeyStore {
  private records: KeyRecord[] = [];
  private mtimeMs = -1;

  constructor(
    private readonly source: string | KeyRecord[],
  ) {
    if (Array.isArray(source)) this.records = source;
    else this.reload();
  }

  private reload(): void {
    if (Array.isArray(this.source)) return;
    try {
      const stat = fs.statSync(this.source);
      if (stat.mtimeMs === this.mtimeMs) return;
      this.records = JSON.parse(fs.readFileSync(this.source, "utf8")) as KeyRecord[];
      this.mtimeMs = stat.mtimeMs;
    } catch {
      // Missing or unreadable key file: nobody can authenticate (fail closed).
      this.records = [];
      this.mtimeMs = -1;
    }
  }

  authenticate(rawKey: string | undefined): Principal | null {
    this.reload();
    if (!rawKey) return null;
    const candidate = Buffer.from(hashKey(rawKey), "hex");
    let match: KeyRecord | null = null;
    // Compare against every record (no early exit) in constant time per comparison.
    for (const rec of this.records) {
      const stored = Buffer.from(rec.hash, "hex");
      if (stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate)) {
        match = rec;
      }
    }
    if (!match || match.revoked) return null;
    return { team: match.team, keyId: match.key_id };
  }
}
