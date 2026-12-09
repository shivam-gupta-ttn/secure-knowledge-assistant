import type { NextFunction, Request, Response } from "express";
import type { KnowledgeService } from "../service.js";
import { extractApiKey, type KeyStore, type Principal } from "./keys.js";

declare module "express-serve-static-core" {
  interface Request {
    principal?: Principal;
  }
}

/**
 * Authenticates every request before any handler runs. Missing, unknown and revoked keys
 * all produce the same 401 body, and the attempt is audit-logged without the key itself.
 */
export function requireApiKey(keys: KeyStore, service: KnowledgeService, tool: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const principal = keys.authenticate(extractApiKey(req.headers));
    if (!principal) {
      service.logUnauthorized(tool);
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    req.principal = principal;
    next();
  };
}
