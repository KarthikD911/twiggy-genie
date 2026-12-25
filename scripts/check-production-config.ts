import { config } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

config({ path: resolve(process.cwd(), ".env") });

const required = [
  "DATABASE_URL",
  "AUTH_SECRET",
  "APP_URL",
  "PUBLIC_API_URL",
  "ALLOWED_ORIGINS",
  "MCP_BASE_URL",
  "LLM_PROVIDER",
  "LLM_MODEL",
  "LLM_API_KEY",
] as const;

const missing = required.filter((key) => !process.env[key]?.trim());
const databaseLooksPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL?.trim() ?? "");
const webDist = resolve(process.cwd(), process.env.WEB_DIST?.trim() || "apps/web/dist");

const report = {
  node_env: process.env.NODE_ENV ?? "unset",
  required_present: Object.fromEntries(required.map((key) => [key, Boolean(process.env[key]?.trim())])),
  missing,
  database_url_looks_like_postgres: databaseLooksPostgres,
  eval_enabled: (process.env.EVAL_ENABLED ?? "true") === "true",
  serve_web: (process.env.SERVE_WEB ?? "false") === "true",
  web_dist_present: existsSync(webDist),
  catalogue_files_present: existsSync(resolve(process.cwd(), "data/restaurants.json")) && existsSync(resolve(process.cwd(), "data/dishes.json")),
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (missing.length > 0 || !databaseLooksPostgres) {
  process.exitCode = 1;
}
