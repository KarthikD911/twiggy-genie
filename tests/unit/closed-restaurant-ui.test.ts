import { describe, expect, it } from "vitest";
import { visibleOrderingRecommendations } from "../../apps/web/src/recommendations.ts";
import type { Recommendation } from "../../apps/web/src/types.ts";

const openCard: Recommendation = {
  dish_id: "D0453",
  name: "Schezwan Fried Rice",
  restaurant_id: "R019",
  restaurant_name: "Royal Co 19",
  price: 228,
  rating: 4.4,
  spice_level: 5,
  veg_type: "veg",
  jain_friendly: false,
  allergens: ["soy"],
  delivery_eta_minutes: 59,
  is_open: true,
  explanation: "catalogue",
};

const closedCard: Recommendation = {
  ...openCard,
  dish_id: "D0305",
  name: "Pani Puri",
  restaurant_id: "R013",
  restaurant_name: "Spice Junction 13",
  is_open: false,
};

describe("closed restaurant recommendation cards", () => {
  it("does not present a closed restaurant as an available ordering choice", () => {
    expect(visibleOrderingRecommendations([openCard, closedCard]).map((item) => item.dish_id)).toEqual(["D0453"]);
    expect(visibleOrderingRecommendations([{ ...closedCard, is_open: undefined }])).toEqual([]);
  });
});
