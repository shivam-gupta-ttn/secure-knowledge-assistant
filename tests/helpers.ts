import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { AuditLog } from "../src/security/audit.js";
import { hashKey, KeyStore, type KeyRecord } from "../src/security/keys.js";
import { KnowledgeService } from "../src/service.js";

export interface TestEnv {
  dir: string;
  logFile: string;
  service: KnowledgeService;
  keys: KeyStore;
  raw: { hr: string; finance: string; general: string; revoked: string };
  readLog(): string;
}

export function makeEnv(): TestEnv {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ska-test-"));
  const logFile = path.join(dir, "audit.log");
  const mk = (team: string, revoked = false) => {
    const raw = `ska_${team}_${crypto.randomBytes(18).toString("base64url")}`;
    const rec: KeyRecord = { key_id: `${team}-${hashKey(raw).slice(0, 8)}`, hash: hashKey(raw), team, revoked };
    return { raw, rec };
  };
  const hr = mk("hr");
  const finance = mk("finance");
  const general = mk("general");
  const revoked = mk("hr", true);
  const keys = new KeyStore([hr.rec, finance.rec, general.rec, revoked.rec]);
  const service = new KnowledgeService(undefined, new AuditLog(logFile));
  return {
    dir,
    logFile,
    service,
    keys,
    raw: { hr: hr.raw, finance: finance.raw, general: general.raw, revoked: revoked.raw },
    readLog: () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""),
  };
}
