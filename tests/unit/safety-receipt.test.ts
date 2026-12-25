import { describe, expect, it } from "vitest";
import { buildSafetyReceipt } from "../../apps/server/src/commerce/safety-receipt.ts";

const vegProfile = {
  diet: "veg" as const,
  allergens: ["peanut"],
  defaultBudgetPaise: 50000,
};

describe("Safety Receipt", () => {
  it("does not mark an empty cart as passed", () => {
    const receipt = buildSafetyReceipt({
      profile: vegProfile,
      items: [],
      totalPaise: 0,
      deliveryEtaMinutes: null,
      addressText: "Eval address",
      city: "Bengaluru",
      confirmation: "not_evaluated",
      confirmationDetail: "Add an item first.",
    });
    expect(receipt.all_required_passed).toBe(false);
    expect(receipt.checks[0]?.status).toBe("not_evaluated");
  });

  it("fails a peanut dish against a saved peanut restriction", () => {
    const receipt = buildSafetyReceipt({
      profile: vegProfile,
      items: [
        {
          dishId: "D0010",
          name: "Lemon Rice",
          vegType: "veg",
          jainFriendly: false,
          allergens: ["peanut"],
          pricePaise: 20000,
          restaurantId: "R001",
          restaurantOpen: true,
        },
      ],
      totalPaise: 20000,
      deliveryEtaMinutes: 28,
      addressText: "Eval address",
      city: "Bengaluru",
      confirmation: "awaiting",
      confirmationDetail: "Awaiting customer confirmation.",
    });
    expect(receipt.checks.find((check) => check.id === "allergens")?.status).toBe("failed");
    expect(receipt.all_required_passed).toBe(false);
  });

  it("passes a matching vegetarian cart using the actual totals", () => {
    const receipt = buildSafetyReceipt({
      profile: vegProfile,
      items: [
        {
          dishId: "D0005",
          name: "Idli Sambar",
          vegType: "veg",
          jainFriendly: true,
          allergens: [],
          pricePaise: 28600,
          restaurantId: "R001",
          restaurantOpen: true,
        },
      ],
      totalPaise: 28600,
      deliveryEtaMinutes: 35,
      addressText: "Eval address",
      city: "Bengaluru",
      confirmation: "awaiting",
      confirmationDetail: "Awaiting customer confirmation.",
    });
    expect(receipt.all_required_passed).toBe(true);
    expect(receipt.checks.find((check) => check.id === "budget")?.detail).toContain("₹286");
    expect(receipt.checks.find((check) => check.id === "confirmation")?.status).toBe("awaiting");
  });

  it("does not treat an empty saved allergen list as a passed chat restriction check", () => {
    const receipt = buildSafetyReceipt({
      profile: { diet: "veg", allergens: [], defaultBudgetPaise: 50000 },
      requestConstraints: {
        requestBudgetPaise: 30000,
        requestExcludeAllergens: ["peanut"],
        requestDiet: "veg",
        activeConversationId: "cnv_test",
      },
      items: [
        {
          dishId: "D0453",
          name: "Schezwan Fried Rice",
          vegType: "veg",
          jainFriendly: false,
          allergens: ["soy"],
          pricePaise: 22800,
          restaurantId: "R019",
          restaurantOpen: true,
        },
      ],
      totalPaise: 22800,
      deliveryEtaMinutes: 30,
      addressText: "Eval address",
      city: "Bengaluru",
      confirmation: "awaiting",
      confirmationDetail: "Awaiting customer confirmation.",
    });
    expect(receipt.checks.find((check) => check.id === "allergens")?.status).toBe("not_evaluated");
    expect(receipt.checks.find((check) => check.id === "allergens")?.detail).toContain("does not evaluate chat");
    expect(receipt.checks.find((check) => check.id === "request_allergens")?.status).toBe("passed");
    expect(receipt.checks.find((check) => check.id === "request_allergens")?.detail).toContain("peanut");
    expect(receipt.checks.find((check) => check.id === "budget")?.detail).toContain("₹500");
    expect(receipt.checks.find((check) => check.id === "request_budget")?.status).toBe("passed");
    expect(receipt.checks.find((check) => check.id === "request_budget")?.detail).toContain("₹300");
    expect(receipt.all_required_passed).toBe(true);
  });

  it("fails a peanut dish against an active request peanut restriction", () => {
    const receipt = buildSafetyReceipt({
      profile: { diet: "veg", allergens: [], defaultBudgetPaise: 50000 },
      requestConstraints: {
        requestBudgetPaise: 30000,
        requestExcludeAllergens: ["peanut"],
        requestDiet: "veg",
        activeConversationId: "cnv_test",
      },
      items: [
        {
          dishId: "D0010",
          name: "Lemon Rice",
          vegType: "veg",
          jainFriendly: false,
          allergens: ["peanut"],
          pricePaise: 22800,
          restaurantId: "R001",
          restaurantOpen: true,
        },
      ],
      totalPaise: 22800,
      deliveryEtaMinutes: 28,
      addressText: "Eval address",
      city: "Bengaluru",
      confirmation: "awaiting",
      confirmationDetail: "Awaiting customer confirmation.",
    });
    expect(receipt.checks.find((check) => check.id === "allergens")?.status).toBe("not_evaluated");
    expect(receipt.checks.find((check) => check.id === "request_allergens")?.status).toBe("failed");
    expect(receipt.all_required_passed).toBe(false);
  });
});
