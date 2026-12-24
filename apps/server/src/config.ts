import { config } from "dotenv";
import { resolve } from "node:path";
import { findRepoRoot } from "@twiggy/database";

const repoRoot = findRepoRoot();
config({ path: resolve(repoRoot, ".env") });

function readOrigins(value: string | undefined): string[] {
  return (value ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const env = {
  port: Number(process.env.PORT ?? 3001),
  databaseUrl: process.env.DATABASE_URL?.trim() ?? "",
  authSecret: process.env.AUTH_SECRET?.trim() ?? "",
  evalEnabled: (process.env.EVAL_ENABLED ?? "true") === "true",
  mcpBaseUrl: process.env.MCP_BASE_URL?.trim() || `http://127.0.0.1:${process.env.PORT ?? 3001}/mcp`,
  llmProvider: process.env.LLM_PROVIDER?.trim() ?? "",
  llmModel: process.env.LLM_MODEL?.trim() ?? "",
  llmApiKey: process.env.LLM_API_KEY?.trim() ?? "",
  llmBaseUrl: process.env.LLM_BASE_URL?.trim() ?? "",
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 30000),
  llmMaxRequestsPerMinute: Number(process.env.LLM_MAX_REQUESTS_PER_MINUTE ?? 8),
  llmMax429RetryAfterMs: Number(process.env.LLM_MAX_429_RETRY_AFTER_MS ?? 60000),
  genieMaxToolCalls: Number(process.env.GENIE_MAX_TOOL_CALLS ?? 8),
  allowedOrigins: [
    ...readOrigins(process.env.ALLOWED_ORIGINS),
    "http://localhost:6274",
    "http://127.0.0.1:6274",
  ],
};
