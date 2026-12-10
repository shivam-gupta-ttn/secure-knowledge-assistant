import fs from "node:fs";
import path from "node:path";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { PERSONAS, questionsFor } from "./questions.js";

export interface ForwardResult {
  status: number;
  body: unknown;
}
/** Sends a question to the real POST /ask with the given raw key. */
export type Forward = (rawKey: string, question: string) => Promise<ForwardResult>;

export interface DemoOptions {
  keysFile?: string;
  publicDir?: string;
  forward?: Forward;
}

/** Parses `NAME=key` lines (ignoring trailing "# comments") from the demo keys file. */
export function readDemoKeys(file: string): Record<string, string> {
  const keys: Record<string, string> = {};
  try {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(\S+)/);
      if (m) keys[m[1]] = m[2];
    }
  } catch {
    // no keys file: personas are reported as unavailable
  }
  return keys;
}

const loopbackForward: Forward = async (rawKey, question) => {
  const res = await fetch(`http://127.0.0.1:${config.API_PORT}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": rawKey },
    body: JSON.stringify({ question }),
    signal: AbortSignal.timeout(120_000),
  });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = { error: "bad_gateway" };
  }
  return { status: res.status, body };
};

const askBody = z.object({
  persona: z.enum(PERSONAS.map((p) => p.id) as [string, ...string[]]),
  question: z.string().trim().min(1).max(config.MAX_QUESTION_CHARS),
});

/**
 * Demo chat page. The browser only ever sees persona labels: the key for the chosen persona
 * is looked up here on the server and the question goes through the real POST /ask, so
 * authentication, access control and the audit log are exactly the production ones.
 * Mounted only when DEMO_UI=1.
 */
export function mountDemo(app: Express, opts: DemoOptions = {}): void {
  const keysFile = path.resolve(opts.keysFile ?? config.DEMO_KEYS_FILE);
  const publicDir = path.resolve(opts.publicDir ?? "public");
  const forward = opts.forward ?? loopbackForward;
  const router = express.Router();

  router.use((_req, res, next) => {
    res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  router.get("/demo/config", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      personas: PERSONAS.map((p) => ({ id: p.id, label: p.label, sees: p.sees, groups: questionsFor(p.id) })),
    });
  });

  router.post("/demo/ask", express.json({ limit: "20kb" }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = askBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    const persona = PERSONAS.find((p) => p.id === parsed.data.persona)!;
    const rawKey = readDemoKeys(keysFile)[persona.keyName];
    if (!rawKey) {
      res.status(503).json({ error: "demo_keys_unavailable" });
      return;
    }
    try {
      const result = await forward(rawKey, parsed.data.question);
      res.status(result.status).json(result.body);
    } catch {
      res.status(502).json({ error: "upstream_unreachable" });
    }
  });

  router.use(express.static(publicDir, { index: "index.html", dotfiles: "ignore" }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: "invalid_request" });
  });

  app.use(router);
}
