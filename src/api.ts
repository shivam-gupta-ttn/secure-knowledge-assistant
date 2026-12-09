import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { AskResult } from "./agent/graph.js";
import { config } from "./config.js";
import { requireApiKey } from "./security/authMiddleware.js";
import type { KeyStore, Principal } from "./security/keys.js";
import type { KnowledgeService } from "./service.js";

export type AskFn = (principal: Principal, question: string) => Promise<AskResult>;

const askBody = z.object({ question: z.string().trim().min(1).max(config.MAX_QUESTION_CHARS) });

export function createApiApp(service: KnowledgeService, keys: KeyStore, ask: AskFn): Express {
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_req, res) => void res.json({ status: "ok" }));

  // Authentication runs first, so unauthenticated callers get 401 regardless of the body.
  app.post("/ask", requireApiKey(keys, service, "ask"), express.json({ limit: "20kb" }), async (req, res) => {
    const principal = req.principal!;
    const started = Date.now();
    const parsed = askBody.safeParse(req.body);
    if (!parsed.success) {
      service.log(principal, "ask", "", "error", 0, started);
      res.status(400).json({ error: "invalid_request", detail: `"question" must be 1-${config.MAX_QUESTION_CHARS} characters` });
      return;
    }
    const { question } = parsed.data;
    try {
      const result = await ask(principal, question);
      service.log(principal, "ask", question, result.found ? "ok" : "not_found", result.citations.length, started);
      res.json({ answer: result.answer, citations: result.citations, found: result.found });
    } catch {
      service.log(principal, "ask", question, "error", 0, started);
      // A backend failure is reported as such; it is never disguised as "I don't know".
      res.status(503).json({ error: "assistant_unavailable" });
    }
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: "invalid_request" });
  });
  return app;
}
