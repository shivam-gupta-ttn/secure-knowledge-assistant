// Generates demo API keys. Only sha256 hashes go to KEYS_PATH; raw keys are printed once
// and saved to a git-ignored file next to it (keys.local.txt). Existing keys are kept
// unless --force is passed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";
import { hashKey, type KeyRecord } from "../src/security/keys.js";

const force = process.argv.includes("--force");
const keysPath = path.resolve(config.KEYS_PATH);
const rawPath = path.join(path.dirname(keysPath), "keys.local.txt");

if (fs.existsSync(keysPath) && !force) {
  console.log(`Keys already exist at ${keysPath} (use --force to regenerate).`);
  process.exit(0);
}

const plan: { name: string; team: string; revoked: boolean }[] = [
  { name: "hr_key", team: "hr", revoked: false },
  { name: "finance_key", team: "finance", revoked: false },
  { name: "general_key", team: "general", revoked: false },
  { name: "revoked_key", team: "hr", revoked: true },
];

const records: KeyRecord[] = [];
const lines: string[] = [];
for (const p of plan) {
  const raw = `ska_${p.team}_${crypto.randomBytes(24).toString("base64url")}`;
  const hash = hashKey(raw);
  records.push({ key_id: `${p.name}-${hash.slice(0, 8)}`, hash, team: p.team, revoked: p.revoked });
  lines.push(`${p.name.toUpperCase()}=${raw}${p.revoked ? "   # revoked, must return 401" : ""}`);
}

fs.mkdirSync(path.dirname(keysPath), { recursive: true });
fs.writeFileSync(keysPath, JSON.stringify(records, null, 2));
fs.writeFileSync(rawPath, lines.join("\n") + "\n", { mode: 0o600 });
console.log(`Wrote key hashes to ${keysPath}`);
console.log(`Raw demo keys (shown once, also saved to ${rawPath}):\n${lines.join("\n")}`);
