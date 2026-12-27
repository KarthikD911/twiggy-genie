import { describe, expect, it } from "vitest";
import { classifyApproval } from "../../apps/server/src/genie/approval.ts";
import { mergeConstraints } from "../../apps/server/src/genie/constraints.ts";
import { requestNeedsClarification } from "../../apps/server/src/genie/clarification.ts";
import { emptyConversationState } from "../../apps/server/src/genie/state.ts";
import { applyConstraintArgs } from "../../apps/server/src/genie/grounding.ts";
import {
  isUsualRequest,
  parseBudgetRupees,
  parseExcludedAllergens,
  parseLiftedAllergens,
  parseQuantity,
  parseRequestBudgetRaise,
  parseSpiceIntent,
} from "../../apps/server/src/genie/language.ts";
import {
  formatFreshPreviewRequired,
  formatRejectedCartModification,
} from "../../apps/server/src/genie/cart-modification.ts";

describe("Hinglish and Hindi parsing", () => {
  it("reads budget, spice, quantity, and allergen refusals from mixed-language requests", () => {
    expect(parseBudgetRupees("₹300 ke andar kuch teekha veg chahiye")).toBe(300);
    expect(parseSpiceIntent("₹300 ke andar kuch teekha veg chahiye")).toBe("spicy");
    expect(parseSpiceIntent("kam teekha")).toBe("less");
    expect(parseQuantity("do kar do")).toBe(2);
    expect(parseQuantity("yes, but make it two")).toBe(2);
    expect(parseQuantity("haan, but make it two")).toBe(2);
    expect(parseQuantity("दो कर दो")).toBe(2);
    expect(parseExcludedAllergens("peanuts bilkul nahi")).toEqual(["peanut"]);
    expect(parseExcludedAllergens("I'm vegetarian and allergic to peanuts. Find me something spicy under ₹300.")).toEqual([
      "peanut",
    ]);
    expect(isUsualRequest("I want my usual.")).toBe(true);
    expect(requestNeedsClarification("₹300 ke andar kuch teekha veg chahiye", emptyConversationState())).toBe(false);
  });

  it("retains every explicitly excluded allergen in multi-item allergy lists", () => {
    expect(parseExcludedAllergens("I am allergic to peanuts, dairy and soy.")).toEqual(["peanut", "dairy", "soy"]);
    expect(parseExcludedAllergens("Find dosa without peanuts or eggs, and avoid gluten.")).toEqual(["peanut", "egg", "gluten"]);
    expect(parseExcludedAllergens("peanuts aur dairy bilkul nahi")).toEqual(["peanut", "dairy"]);
    expect(parseExcludedAllergens("No tree nuts & eggs.")).toEqual(["tree_nut", "egg"]);
    expect(parseExcludedAllergens("Peanut allergy, avoid dairy")).toEqual(expect.arrayContaining(["peanut", "dairy"]));
    expect(parseExcludedAllergens("Gluten-free and dairy-free please")).toEqual(["gluten", "dairy"]);
    expect(parseExcludedAllergens("Egg fried rice with free delivery")).toEqual([]);
    expect(parseExcludedAllergens("I am no longer allergic to peanuts.")).toEqual([]);
    const constraints = mergeConstraints({ excludeAllergens: ["shellfish"] }, "No peanuts and soy");
    expect(constraints.excludeAllergens).toEqual(["shellfish", "peanut", "soy"]);
    expect(applyConstraintArgs("search_restaurants", {}, constraints)).toMatchObject({
      exclude_allergens: ["shellfish", "peanut", "soy"],
    });
  });

  it("keeps Hinglish constraints on later search filters", () => {
    const constraints = mergeConstraints({}, "₹300 ke andar kuch teekha veg chahiye, peanuts bilkul nahi");
    expect(constraints.maxBudgetRupees).toBe(300);
    expect(constraints.minSpiceLevel).toBe(3);
    expect(constraints.excludeAllergens).toEqual(["peanut"]);
    expect(constraints.dietHint).toBe("veg");
    expect(applyConstraintArgs("search_restaurants", { city: "Bengaluru" }, constraints)).toMatchObject({
      max_price: 300,
      budget: 300,
      min_spice_level: 3,
      exclude_allergens: ["peanut"],
      diet: "veg",
    });
  });

  it("lowers spice after an earlier teekha request", () => {
    const first = mergeConstraints({}, "kuch teekha chahiye");
    const second = mergeConstraints(first, "kam teekha");
    expect(first.minSpiceLevel).toBe(3);
    expect(second.minSpiceLevel).toBeUndefined();
    expect(second.spicePreference).toBe(2);
  });

  it("does not weaken an active request budget or allergen exclusion without a clear relaxation", () => {
    const first = mergeConstraints({}, "I'm vegetarian and allergic to peanuts. Find me something spicy under ₹300.");
    const weakerBudget = mergeConstraints(first, "Find something under ₹500.");
    const unrelated = mergeConstraints(first, "Thanks, that looks fine.");
    const raised = mergeConstraints(first, "Raise the request budget to ₹500.");
    const lifted = mergeConstraints(first, "I am no longer allergic to peanuts.");
    expect(weakerBudget.maxBudgetRupees).toBe(300);
    expect(unrelated.maxBudgetRupees).toBe(300);
    expect(unrelated.excludeAllergens).toEqual(["peanut"]);
    expect(raised.maxBudgetRupees).toBe(500);
    expect(lifted.excludeAllergens).toBeUndefined();
    expect(parseRequestBudgetRaise("Raise the request budget to ₹500.")).toBe(500);
    expect(parseLiftedAllergens("I am no longer allergic to peanuts.")).toEqual(["peanut"]);
    expect(parseExcludedAllergens("I am no longer allergic to peanuts.")).toEqual([]);
  });
});

describe("Hinglish approval gates", () => {
  it("accepts clear Hinglish approval and rejects wait, no, or modified replies", () => {
    expect(classifyApproval("haan, order kar do").kind).toBe("approve");
    expect(classifyApproval("हाँ, ऑर्डर कर दो").kind).toBe("approve");
    expect(classifyApproval("nahi, ruko").kind).toBe("reject");
    expect(classifyApproval("नहीं, रुको").kind).toBe("reject");
    expect(classifyApproval("haan, lekin do kar do").kind).toBe("modify");
    expect(classifyApproval("yes, but make it two").kind).toBe("modify");
    expect(classifyApproval("haan, but make it two").kind).toBe("modify");
    expect(classifyApproval("yes, lekin do kar do").kind).toBe("modify");
    expect(classifyApproval("हाँ, लेकिन दो कर दो").kind).toBe("modify");
    expect(classifyApproval("ruko").kind).toBe("reject");
  });

  it("explains a rejected quantity change from the actual cart state", () => {
    const message = formatRejectedCartModification({
      cart: {
        items: [{ name: "Idli Sambar", quantity: 1 }],
        total: 286,
        budget: 500,
      },
      requestedQuantity: 2,
      error: "BUDGET_EXCEEDED",
      details: { total_paise: 57200, budget_paise: 50000 },
    });
    expect(message).toContain("The modification was not applied.");
    expect(message).toContain("The cart remains at 1 × Idli Sambar, total ₹286.");
    expect(message).toContain("₹572");
    expect(message).toContain("₹500");
    expect(message).toContain("cheaper option");
    expect(message).toContain("higher budget");
    expect(formatFreshPreviewRequired()).toContain("fresh preview");
  });
});
