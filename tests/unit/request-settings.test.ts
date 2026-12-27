import { describe, it, expect } from "vitest";
import { requestConstraintsPatchSchema } from "@twiggy/contracts";
import { applyExplicitRelaxation, applyRequestConstraintsPatch, effectiveGuardProfile } from "../../apps/server/src/commerce/cart-constraints.js";
import { parseExcludedAllergens, parseLiftedAllergens } from "../../apps/server/src/genie/language.js";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestSettings } from "../../apps/web/src/App";
import type { Cart, Profile } from "../../apps/web/src/types";

const current = { requestBudgetPaise: 30000, requestDiet: "jain", requestExcludeAllergens: ["peanut", "dairy"], activeConversationId: "c" };
const saved = { diet: "veg" as const, allergens: ["peanut"], defaultBudgetPaise: 50000 };

describe("request filter settings", () => {
  it("clears only the active diet in chat and restores saved vegetarian filtering", () => {
    const next = applyExplicitRelaxation(current, "Reset the active diet");
    expect(next).toEqual({ ...current, requestDiet: null });
    expect(effectiveGuardProfile(saved, next)).toEqual({ ...saved, allergens: ["peanut", "dairy"], defaultBudgetPaise: 30000 });
  });
  it("supports explicit diet and budget resets without changing allergies", () => {
    expect(applyExplicitRelaxation(current, "Change my request diet to vegetarian.").requestDiet).toBe("veg");
    expect(applyExplicitRelaxation(current, "Use my saved budget")).toEqual({ ...current, requestBudgetPaise: null });
    expect(applyExplicitRelaxation(current, "Find vegetarian food under ₹500")).toEqual(current);
  });
  it("explicit API settings preserve omitted fields and never override saved rules", () => {
    const next = applyRequestConstraintsPatch(current, requestConstraintsPatchSchema.parse({ version: 3, diet: null }));
    expect(next).toEqual({ ...current, requestDiet: null });
    const relaxed = applyRequestConstraintsPatch(next, { version: 3, diet: "nonveg", budget: 800, exclude_allergens: [] });
    expect(effectiveGuardProfile(saved, relaxed)).toEqual(saved);
  });
  it("rejects invalid and unexpected API data", () => {
    for (const value of [{version: 1}, {version: 1, diet: "anything"}, {version: 1, budget: -3}, {version: 1, exclude_allergens: ["unknown"]}, {version: 1, diet: null, user_id: "other"}]) {
      expect(requestConstraintsPatchSchema.safeParse(value).success).toBe(false);
    }
  });
  it("never interprets mixed allergy instructions as permission to remove exclusions", () => {
    expect(parseLiftedAllergens("I am no longer allergic to peanuts.")).toEqual(["peanut"]);
    expect(parseLiftedAllergens("I am not allergic to peanuts but avoid dairy")).toEqual([]);
    expect(applyExplicitRelaxation(current, "I am not allergic to peanuts but avoid dairy")).toEqual(current);
  });
  it("clears all request allergens for explicit corrections, including the reported phrase, without clearing saved rules", () => {
    const active = { ...current, requestExcludeAllergens: ["peanut", "dairy", "soy"] };
    for (const message of [
      "remove all my allergens im not allergic to anything",
      "Clear all request allergen exclusions.",
      "I’m not allergic to anything.",
      "I have no allergies",
    ]) {
      const next = applyExplicitRelaxation(active, message);
      expect(next).toEqual({ ...active, requestExcludeAllergens: [] });
      expect(effectiveGuardProfile(saved, next).allergens).toEqual(["peanut"]);
      expect(parseExcludedAllergens(message)).toEqual([]);
    }
    expect(applyExplicitRelaxation(active, "Remove peanut and dairy exclusions.").requestExcludeAllergens).toEqual(["soy"]);
    for (const message of [
      "Do not remove all my allergens",
      "Remove all my allergens?",
      "I have no allergies but avoid dairy",
      "Clear all allergens except peanuts",
      'The restaurant said "clear all allergens"',
    ]) {
      expect(applyExplicitRelaxation(active, message)).toEqual(active);
    }
  });

  it("renders the effective, saved and request restrictions even while the edit form is collapsed", () => {
    const profile: Profile = { display_name: "Eval", email: "eval@example.invalid", diet: "veg", allergens: ["peanut"], budget: 500, city: "Bengaluru", address: "Eval address" };
    const cart: Cart = { version: 1, restaurant: null, items: [], total: 0, subtotal: 0, fees: 0, budget: 500, request_budget: 300, effective_budget: 300, request_diet: "jain", effective_diet: "jain", request_exclude_allergens: ["dairy", "soy"], budget_ok: true, delivery_eta_minutes: null };
    const render = (value: Cart) => renderToStaticMarkup(createElement(RequestSettings, { profile, cart: value, busy: false, onSave: () => {}, onClearAllergens: () => {} }));
    const visible = render(cart).split("<details")[0]!;
    expect(visible).toContain("Clear request exclusions");
    expect(visible).toContain("Limit ₹300");
    expect(visible).toContain("No Peanuts");
    expect(visible).toContain("No Dairy");
    expect(visible).toContain("No Soy");
    expect(visible).toContain("Saved: Vegetarian · ₹500 · Exclusions: Peanuts");
    expect(visible).toContain("Request: Jain · ₹300 · Exclusions: Dairy, Soy");
    const cleared = render({ ...cart, request_exclude_allergens: [] }).split("<details")[0]!;
    expect(cleared).not.toContain("Clear request exclusions");
    expect(cleared).toContain("No Peanuts");
    expect(cleared).not.toContain("No Dairy");
    expect(cleared).toContain("Request: Jain · ₹300 · Exclusions: None");
  });

});
