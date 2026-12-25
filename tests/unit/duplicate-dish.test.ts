import { describe, expect, it } from "vitest";
import { ambiguousDuplicateDish, formatGroundedRecommendations } from "../../apps/server/src/genie/grounding.ts";

const shown = [
  {
    dish_id: "D0333",
    name: "Quinoa Salad (Regular)",
    restaurant_id: "R014",
    restaurant_name: "Urban Kitchen 14",
    price: 273,
    rating: 3,
    spice_level: 0,
    veg_type: "veg",
    jain_friendly: true,
    allergens: ["tree_nut"],
    delivery_eta_minutes: 37,
    is_open: true,
    explanation: "catalogue",
  },
];

describe("duplicate dish names", () => {
  it("includes the dish ID in grounded recommendation text", () => {
    const text = formatGroundedRecommendations(shown, {});
    expect(text).toContain("D0333 Quinoa Salad (Regular)");
  });

  it("asks before adding a same-named dish whose ID was not shown", () => {
    const message = ambiguousDuplicateDish({ id: "D0338", name: "Quinoa Salad (Regular)" }, shown);
    expect(message).toContain("D0333");
    expect(message).toContain("D0338");
    expect(message).toContain("was not added");
  });

  it("allows the exact shown dish ID", () => {
    expect(ambiguousDuplicateDish({ id: "D0333", name: "Quinoa Salad (Regular)" }, shown)).toBeNull();
  });
});
