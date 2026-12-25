import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";

config({ path: resolve(process.cwd(), ".env") });

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim() && process.env.AUTH_SECRET?.trim());

describe.skipIf(!hasDatabase)("production-facing health and public config", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    // createApp does not open its own listener in this test.
  });

  it("returns health on /api/health and /health", async () => {
    const apiHealth = await request(app).get("/api/health");
    const hostHealth = await request(app).get("/health");
    expect(apiHealth.status).toBe(200);
    expect(hostHealth.status).toBe(200);
    expect(apiHealth.body.service).toBe("twiggy-genie-server");
    expect(hostHealth.body.database).toBe(apiHealth.body.database);
  });

  it("exposes public URLs without secrets", async () => {
    const response = await request(app).get("/api/public-config");
    expect(response.status).toBe(200);
    expect(response.body.public_api_url).toEqual(expect.any(String));
    expect(response.body.mcp_url).toEqual(expect.stringContaining("/mcp"));
    expect(JSON.stringify(response.body)).not.toMatch(/AUTH_SECRET|LLM_API_KEY|postgres:\/\//);
  });

  it("allows the configured local frontend origin", async () => {
    const response = await request(app).get("/api/health").set("Origin", "http://localhost:5173");
    expect(response.status).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });
});
