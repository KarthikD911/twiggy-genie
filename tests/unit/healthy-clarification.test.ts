import { describe, expect, it } from "vitest";
import { hasNutritionTarget, isBroadHealthRequest, isBroadComfortRequest, clarifyingQuestion, requestNeedsClarification } from "../../apps/server/src/genie/clarification.ts";
import { isReadOnlyFoodRequest, mergeConstraints } from "../../apps/server/src/genie/constraints.ts";
import { parseBudgetRupees } from "../../apps/server/src/genie/language.ts";
import { emptyConversationState } from "../../apps/server/src/genie/state.ts";

describe("broad meal preferences", () => {
  it.each([
    "Something healthy under 300", "I want comforting and healthy dinner under 500",
    "Find comfort food", "healthy dinner under 500", "dinner for me",
  ])("searches without unnecessary clarification: %s", (message) => {
    expect(isReadOnlyFoodRequest(message)).toBe(true);
    expect(requestNeedsClarification(message, emptyConversationState())).toBe(false);
  });
  it("recognizes a comforting dinner without confusing it with a nutritional claim", () => {
    expect(isBroadHealthRequest("I want comforting and healthy dinner under 500")).toBe(true);
    expect(isBroadComfortRequest("I want comforting and healthy dinner under 500")).toBe(true);
    expect(mergeConstraints({}, "I want comforting and healthy dinner under 500")).toMatchObject({ comfort: true, mealKind: "main", maxBudgetRupees: 500 });
  });
  it("does not block a specific dish search", () => {
    expect(isBroadHealthRequest("a healthy salad under ₹300")).toBe(false);
    expect(isBroadHealthRequest("vegetarian dosa under ₹300")).toBe(false);
  });
  it("does not silently relax a numeric nutrition target or mistake calories for INR", () => {
    const message = "Find dinner under 500 calories";
    expect(hasNutritionTarget(message)).toBe(true);
    expect(parseBudgetRupees(message)).toBeUndefined();
    expect(requestNeedsClarification(message, emptyConversationState())).toBe(true);
    expect(clarifyingQuestion(message)).toContain("does not include nutrition information");
    expect(parseBudgetRupees("Find dinner under ₹500")).toBe(500);
  });
});
