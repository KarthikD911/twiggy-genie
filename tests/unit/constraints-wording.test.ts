import { describe, expect, it } from "vitest";
import { mergeConstraints } from "../../apps/server/src/genie/constraints.ts";

describe("constraint wording", () => {
  it("reads budget and ETA limits from different phrasings", () => {
    expect(mergeConstraints({}, "spicy food under 300 that arrives in 30 minutes").maxBudgetRupees).toBe(300);
    expect(mergeConstraints({}, "spicy food under 300 that arrives in 30 minutes").maxEtaMinutes).toBe(30);
    expect(mergeConstraints({}, "less than ₹250 and less than 25 mins").maxBudgetRupees).toBe(250);
    expect(mergeConstraints({}, "less than ₹250 and less than 25 mins").maxEtaMinutes).toBe(25);
    expect(mergeConstraints({}, "budget of 400, max 20 minutes").maxBudgetRupees).toBe(400);
    expect(mergeConstraints({}, "budget of 400, max 20 minutes").maxEtaMinutes).toBe(20);
    expect(mergeConstraints({}, "up to 350 rupees within 40 minutes").maxBudgetRupees).toBe(350);
    expect(mergeConstraints({}, "up to 350 rupees within 40 minutes").maxEtaMinutes).toBe(40);
  });

  it("treats an explicit spicy request as a minimum dish spice level", () => {
    expect(mergeConstraints({}, "order something spicy under 300 that arrives in 30 minutes").minSpiceLevel).toBe(3);
    expect(mergeConstraints({}, "something very spicy").minSpiceLevel).toBe(4);
    expect(mergeConstraints({}, "Show something less spicy").minSpiceLevel).toBeUndefined();
    expect(mergeConstraints({}, "Show something less spicy").spicePreference).toBe(2);
  });
});
