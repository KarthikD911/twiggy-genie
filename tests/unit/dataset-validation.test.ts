import { describe, expect, it } from "vitest";
import { loadCanonicalDataset, validateDataset } from "../../packages/database/src/dataset.ts";

describe("canonical dataset", () => {
  it("validates the supplied JSON and CSV files", () => {
    const result = validateDataset();
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.restaurantCount).toBe(120);
    expect(result.dishCount).toBe(3000);
    expect(result.spiceLevelZeroCount).toBeGreaterThan(0);
  });

  it("preserves original IDs R001 and D0001", () => {
    const { restaurants, dishes } = loadCanonicalDataset();
    expect(restaurants[0]?.id).toBe("R001");
    expect(dishes[0]?.id).toBe("D0001");
    expect(dishes[0]?.restaurant_id).toBe("R001");
  });

  it("accepts spice level 0", () => {
    const { dishes } = loadCanonicalDataset();
    const mildDish = dishes.find((dish) => dish.id === "D0013");
    expect(mildDish?.spice_level).toBe(0);
  });
});
