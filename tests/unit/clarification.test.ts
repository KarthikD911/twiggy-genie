import { describe, expect, it } from "vitest";
import { clarifyingQuestion, requestNeedsClarification } from "../../apps/server/src/genie/clarification.ts";
import { emptyConversationState } from "../../apps/server/src/genie/state.ts";
import { mergeConstraints } from "../../apps/server/src/genie/constraints.ts";

describe("clarification gate", () => {
  it("asks for clarification when the food request is genuinely vague", () => {
    const state = emptyConversationState();
    expect(requestNeedsClarification("something nice", state)).toBe(true);
    expect(clarifyingQuestion("something nice")).toBe("What kind of food would you like?");
    expect(requestNeedsClarification("make it two", state)).toBe(true);
  });

  it("does not ask when the user already supplied enough information", () => {
    expect(requestNeedsClarification("Find a vegetarian dosa under ₹300 within 30 minutes", emptyConversationState())).toBe(
      false,
    );
    const spicy = {
      ...emptyConversationState(),
      constraints: mergeConstraints({}, "order something spicy under 300 that arrives in 30 minutes"),
    };
    expect(requestNeedsClarification("order something spicy under 300 that arrives in 30 minutes", spicy)).toBe(false);
    expect(requestNeedsClarification("I want prawn curry", emptyConversationState())).toBe(false);
    expect(requestNeedsClarification("order from Spice House 7, whatever they recommend", emptyConversationState())).toBe(
      false,
    );
    expect(
      requestNeedsClarification("make it two", {
        ...emptyConversationState(),
        lastCartItemId: "item-1",
      }),
    ).toBe(false);
  });
});
