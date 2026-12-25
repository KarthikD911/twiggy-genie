import { describe, expect, it } from "vitest";
import { healthResponseSchema, restaurantSearchQuerySchema } from "../../packages/contracts/src/index.ts";

describe("API contracts", () => {
  it("accepts a health payload", () => {
    const parsed = healthResponseSchema.parse({
      status: "degraded",
      service: "twiggy-genie-server",
      database: "not_configured",
      timestamp: new Date().toISOString(),
    });
    expect(parsed.database).toBe("not_configured");
  });

  it("parses restaurant search query defaults", () => {
    const parsed = restaurantSearchQuerySchema.parse({ city: "Bengaluru" });
    expect(parsed.limit).toBe(20);
    expect(parsed.offset).toBe(0);
    expect(parsed.city).toBe("Bengaluru");
  });

  it("maps the MCP query alias onto the HTTP name filter", () => {
    const parsed = restaurantSearchQuerySchema.parse({ query: "Spice Junction 13", city: "Bengaluru" });
    expect(parsed.q).toBe("Spice Junction 13");
    expect(parsed).not.toHaveProperty("query");
  });

  it("rejects unknown restaurant search parameters", () => {
    const parsed = restaurantSearchQuerySchema.safeParse({ city: "Bengaluru", not_a_filter: "1" });
    expect(parsed.success).toBe(false);
  });

  it("accepts matching q and query values", () => {
    const parsed = restaurantSearchQuerySchema.parse({
      q: "Chaat Hub 1",
      query: "Chaat Hub 1",
      city: "Bengaluru",
    });
    expect(parsed.q).toBe("Chaat Hub 1");
  });

  it("rejects conflicting q and query values", () => {
    const parsed = restaurantSearchQuerySchema.safeParse({
      q: "Chaat Hub 1",
      query: "Spice Junction 13",
      city: "Bengaluru",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.message).join("; ")).toContain(
        "q and query must match when both are provided.",
      );
    }
  });
});
