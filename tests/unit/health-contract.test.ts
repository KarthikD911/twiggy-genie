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
});
