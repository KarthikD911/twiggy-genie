import type { NextFunction, Request, Response } from "express";
import type { Database } from "@twiggy/database";
import { authenticate, type AuthUser } from "./auth/service.js";
import { AppError, toErrorBody } from "./errors.js";

export type AuthedRequest = Request & { user?: AuthUser; token?: string };

export function readBearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return undefined;
  return token;
}

export function requireDatabase(db: Database | null): Database {
  if (!db) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "PostgreSQL is not available.");
  }
  return db;
}

export function createAuthMiddleware(db: Database | null, secret: string) {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      const database = requireDatabase(db);
      const token = readBearerToken(req.header("authorization"));
      req.token = token;
      req.user = await authenticate(database, secret, token);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof AppError) {
    res.status(error.status).json(toErrorBody(error));
    return;
  }
  res.status(500).json({
    error: "INTERNAL_ERROR",
    message: "Something went wrong.",
  });
}
