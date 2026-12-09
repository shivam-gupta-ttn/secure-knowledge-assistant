import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractApiKey, hashKey, KeyStore } from "../src/security/keys.js";
import { makeEnv } from "./helpers.js";

describe("api keys", () => {
  const env = makeEnv();

  it("maps a valid key to its team", () => {
    expect(env.keys.authenticate(env.raw.hr)?.team).toBe("hr");
    expect(env.keys.authenticate(env.raw.finance)?.team).toBe("finance");
    expect(env.keys.authenticate(env.raw.general)?.team).toBe("general");
  });

  it("rejects missing, unknown and revoked keys", () => {
    expect(env.keys.authenticate(undefined)).toBeNull();
    expect(env.keys.authenticate("")).toBeNull();
    expect(env.keys.authenticate("ska_hr_not-a-real-key")).toBeNull();
    expect(env.keys.authenticate(env.raw.revoked)).toBeNull();
  });

  it("reads X-API-Key and Bearer headers", () => {
    expect(extractApiKey({ "x-api-key": "abc" })).toBe("abc");
    expect(extractApiKey({ authorization: "Bearer xyz" })).toBe("xyz");
    expect(extractApiKey({})).toBeUndefined();
  });

  it("stores only hashes and picks up revocation without a restart", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ska-keys-")), "keys.json");
    const raw = "ska_hr_example_key_value_1234567890";
    fs.writeFileSync(file, JSON.stringify([{ key_id: "k1", hash: hashKey(raw), team: "hr", revoked: false }]));
    const store = new KeyStore(file);
    expect(fs.readFileSync(file, "utf8")).not.toContain(raw);
    expect(store.authenticate(raw)?.team).toBe("hr");
    fs.writeFileSync(file, JSON.stringify([{ key_id: "k1", hash: hashKey(raw), team: "hr", revoked: true }]));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(store.authenticate(raw)).toBeNull();
  });

  it("fails closed when the key file is missing", () => {
    expect(new KeyStore("/nonexistent/keys.json").authenticate("anything")).toBeNull();
  });
});
