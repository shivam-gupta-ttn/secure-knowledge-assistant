import fs from "node:fs";
import { buildIndex } from "../src/ingest/buildIndex.js";
import { config } from "../src/config.js";

// Tests exercise the real index; build it once if it does not exist yet.
export default async function setup() {
  if (!fs.existsSync(config.INDEX_PATH)) await buildIndex({ quiet: true });
}
