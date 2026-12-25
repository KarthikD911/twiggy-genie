import { describe, expect, it } from "vitest";
import {
  dietAllowsDish,
  validateCartBudget,
  validateDishEligibility,
  validateQuantity,
} from "../../apps/server/src/guardrails/guard.ts";

const openRestaurant = { id: "R001", isOpen: true };
const closedRestaurant = { id: "R013", isOpen: false };

describe("Genie Guard", () => {
  it("enforces diet categories", () => {
    expect(dietAllowsDish("veg", { id: "D0001", vegType: "veg", jainFriendly: false, allergens: [], pricePaise: 34300 })).toBe(true);
    expect(dietAllowsDish("veg", { id: "D0002", vegType: "nonveg", jainFriendly: false, allergens: [], pricePaise: 28600 })).toBe(false);
    expect(dietAllowsDish("veg", { id: "D0056", vegType: "egg", jainFriendly: false, allergens: ["egg"], pricePaise: 27700 })).toBe(false);
    expect(dietAllowsDish("jain", { id: "D0001", vegType: "veg", jainFriendly: false, allergens: [], pricePaise: 34300 })).toBe(false);
    expect(dietAllowsDish("jain", { id: "D0003", vegType: "veg", jainFriendly: true, allergens: [], pricePaise: 34300 })).toBe(true);
    expect(dietAllowsDish("eggetarian", { id: "D0056", vegType: "egg", jainFriendly: false, allergens: ["egg"], pricePaise: 27700 })).toBe(true);
    expect(dietAllowsDish("eggetarian", { id: "D0002", vegType: "nonveg", jainFriendly: false, allergens: [], pricePaise: 28600 })).toBe(false);
    expect(dietAllowsDish("nonveg", { id: "D0002", vegType: "nonveg", jainFriendly: false, allergens: [], pricePaise: 28600 })).toBe(true);
  });

  it("rejects listed allergen conflicts and aliases", () => {
    const peanutDish = {
      id: "D0010",
      vegType: "veg",
      jainFriendly: true,
      allergens: ["peanut"],
      pricePaise: 22800,
    };
    const result = validateDishEligibility(
      { diet: "veg", allergens: ["peanuts"], defaultBudgetPaise: 50000 },
      openRestaurant,
      peanutDish,
    );
    expect(result.allowed).toBe(false);
    expect(result.code).toBe("ALLERGEN_CONFLICT");
    expect(result.message).toBe("This item contains a listed allergen saved on this profile.");
  });

  it("distinguishes saved profile allergen conflicts from active chat restrictions", () => {
    const peanutDish = {
      id: "D0010",
      vegType: "veg",
      jainFriendly: true,
      allergens: ["peanut"],
      pricePaise: 22800,
    };
    const requestOnly = validateDishEligibility(
      { diet: "veg", allergens: ["peanut"], defaultBudgetPaise: 50000 },
      openRestaurant,
      peanutDish,
      { savedAllergens: [], requestAllergens: ["peanut"] },
    );
    const both = validateDishEligibility(
      { diet: "veg", allergens: ["peanut"], defaultBudgetPaise: 50000 },
      openRestaurant,
      peanutDish,
      { savedAllergens: ["peanut"], requestAllergens: ["peanut"] },
    );
    expect(requestOnly.code).toBe("ALLERGEN_CONFLICT");
    expect(requestOnly.message).toBe("This item contains an allergen excluded by the active chat restriction.");
    expect(both.code).toBe("ALLERGEN_CONFLICT");
    expect(both.message).toBe(
      "This item contains an allergen that is both saved on this profile and excluded by the active chat restriction.",
    );
  });

  it("rejects closed restaurants and invalid quantities", () => {
    const closed = validateDishEligibility(
      { diet: "veg", allergens: [], defaultBudgetPaise: null },
      closedRestaurant,
      { id: "D0301", vegType: "veg", jainFriendly: false, allergens: [], pricePaise: 10000 },
    );
    expect(closed.code).toBe("RESTAURANT_CLOSED");
    expect(validateQuantity(0).code).toBe("INVALID_QUANTITY");
    expect(validateQuantity(1.5).code).toBe("INVALID_QUANTITY");
    expect(validateQuantity(2).allowed).toBe(true);
  });

  it("checks the complete cart total against budget", () => {
    expect(validateCartBudget(34300, 30000).code).toBe("BUDGET_EXCEEDED");
    expect(validateCartBudget(22800, 30000).allowed).toBe(true);
  });
});
