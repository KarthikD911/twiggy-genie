import { config } from "dotenv";
import { resolve } from "node:path";
import { findRepoRoot } from "@twiggy/database";

const repoRoot = findRepoRoot();
config({ path: resolve(repoRoot, ".env") });

function readOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

const port = Number(process.env.PORT ?? 3001);
const nodeEnv = process.env.NODE_ENV?.trim() || "development";
const production = nodeEnv === "production";
const appUrl = process.env.APP_URL?.trim() || (production ? "" : "http://localhost:5173");
const publicApiUrl = process.env.PUBLIC_API_URL?.trim() || `http://127.0.0.1:${port}`;
const configuredOrigins = readOrigins(process.env.ALLOWED_ORIGINS);
const localOrigins = production
  ? []
  : ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:6274", "http://127.0.0.1:6274"];

export const env = {
  nodeEnv,
  production,
  port,
  host: process.env.HOST?.trim() || "0.0.0.0",
  databaseUrl: process.env.DATABASE_URL?.trim() ?? "",
  authSecret: process.env.AUTH_SECRET?.trim() ?? "",
  evalEnabled: (process.env.EVAL_ENABLED ?? "true") === "true",
  appUrl,
  publicApiUrl,
  mcpBaseUrl: process.env.MCP_BASE_URL?.trim() || `${publicApiUrl.replace(/\/$/, "")}/mcp`,
  llmProvider: process.env.LLM_PROVIDER?.trim() ?? "",
  llmModel: process.env.LLM_MODEL?.trim() ?? "",
  llmApiKey: process.env.LLM_API_KEY?.trim() ?? "",
  llmBaseUrl: process.env.LLM_BASE_URL?.trim() ?? "",
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 30000),
  llmMaxRequestsPerMinute: Number(process.env.LLM_MAX_REQUESTS_PER_MINUTE ?? 8),
  llmMax429RetryAfterMs: Number(process.env.LLM_MAX_429_RETRY_AFTER_MS ?? 60000),
  genieMaxToolCalls: Number(process.env.GENIE_MAX_TOOL_CALLS ?? 8),
  serveWeb: (process.env.SERVE_WEB ?? (production ? "true" : "false")) === "true",
  webDist: process.env.WEB_DIST?.trim() || resolve(repoRoot, "apps/web/dist"),
  allowedOrigins: unique([
    ...configuredOrigins,
    ...(appUrl ? [appUrl] : []),
    ...localOrigins,
    ...(!production && configuredOrigins.length === 0 ? ["http://localhost:5173"] : []),
  ]),
};
