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
});
