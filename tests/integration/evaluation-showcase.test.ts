import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { config } from "dotenv";
import { resolve } from "node:path";
import { createApp } from "../../apps/server/src/app.ts";

config({ path: resolve(process.cwd(), ".env") });

describe("evaluation showcase endpoint", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createApp();
  });

  it("returns the sanitized read-only summary without secrets or raw traces", async () => {
    const response = await request(app).get("/api/evaluation/showcase");
    expect(response.status).toBe(200);
    expect(response.body.available).toBe(true);
    expect([25, 40]).toContain(response.body.completed_intents);
    expect(response.body.strict_passes + response.body.strict_failures).toBe(response.body.completed_intents);
    if (response.body.completed_intents === 25) {
      expect(response.body.strict_passes).toBe(24);
      expect(response.body.strict_failures).toBe(1);
      expect(response.body.token_usage).toBe("unavailable");
      expect(response.body.estimated_cost).toBe("unavailable");
      expect(response.body.combined_note).toContain("not a single clean-code run");
    }
    expect(response.body.later_checks?.some((check: { id: string }) => check.id === "closed_restaurant_public_recheck")).toBe(true);
    expect(JSON.stringify(response.body)).not.toMatch(/AUTH_SECRET|LLM_API_KEY|Bearer |postgres:\/\//);
    expect(JSON.stringify(response.body)).not.toContain("tool_trace");
    expect(JSON.stringify(response.body)).not.toContain("order something spicy");
  });
});
