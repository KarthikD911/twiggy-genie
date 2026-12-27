import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSafetyReceipt } from "../../apps/server/src/commerce/safety-receipt";
import { summarizeReceipt, TrustShield } from "../../apps/web/src/components/TrustShield";
import { canPreviewCart, CartPanel } from "../../apps/web/src/components/CartPanel";
import { PreviewCard } from "../../apps/web/src/components/OrderPreview";
import type { Cart, Preview, SafetyReceipt } from "../../apps/web/src/types";

const cart: Cart = {
  version: 1, restaurant: { id: "R019", name: "Royal Co 19", is_open: true },
  items: [{ id: "item", dish_id: "D0453", name: "Schezwan Fried Rice", quantity: 1,
    unit_price: 228, line_total: 228, veg_type: "veg", jain_friendly: false, allergens: ["soy"] }],
  subtotal: 228, fees: 0, total: 228, budget: 500, request_budget: 300,
  effective_budget: 300, request_exclude_allergens: ["peanut"], budget_ok: true, delivery_eta_minutes: 47,
};
const input = {
  profile: { diet: "veg" as const, allergens: [], defaultBudgetPaise: 50000 },
  requestConstraints: { requestBudgetPaise: 30000, requestExcludeAllergens: ["peanut"], requestDiet: null, activeConversationId: "test" },
  items: [{ dishId: "D0453", name: "Schezwan Fried Rice", vegType: "veg" as const, jainFriendly: false, allergens: ["soy"], pricePaise: 22800, restaurantId: "R019", restaurantOpen: true }],
  totalPaise: 22800, deliveryEtaMinutes: 47, addressText: "Evaluation address", city: "Bengaluru",
  confirmation: "awaiting" as const, confirmationDetail: "Awaiting customer confirmation.",
};
const receipt: SafetyReceipt = buildSafetyReceipt(input);
const failed = buildSafetyReceipt({ ...input, totalPaise: 45600 });
const empty = buildSafetyReceipt({ ...input, items: [], totalPaise: 0, deliveryEtaMinutes: null, confirmation: "not_evaluated" });
const noop = () => undefined;

describe("Phase 1 Trust Shield", () => {
  it("reports actual server checks, excluding not-evaluated and customer approval from the denominator", () => {
    expect(summarizeReceipt(receipt)).toMatchObject({ passed: 7, total: 7, notEvaluated: 2, confirmation: "awaiting", verified: true });
    const html = renderToStaticMarkup(createElement(TrustShield, { receipt, cart }));
    expect(html).toContain("7/7 applicable checks passed");
    expect(html).toContain("Saved allergens · None set");
    expect(html).toContain("Approval: Awaiting");
    expect(html).toContain("cross-contact not verified");
    expect(html).toContain("View full Safety Receipt");
    expect(html).toContain("Awaiting customer confirmation.");
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
  });
  it("never marks an empty or missing receipt verified", () => {
    for (const value of [empty, null]) {
      expect(summarizeReceipt(value).verified).toBe(false);
      expect(renderToStaticMarkup(createElement(TrustShield, { receipt: value }))).toContain("Checks not evaluated");
    }
  });
  it("keeps failed and inconsistent server checks visible without showing verified", () => {
    expect(summarizeReceipt(failed)).toMatchObject({ verified: false, failed: 1 });
    expect(summarizeReceipt({ ...receipt, all_required_passed: false }).verified).toBe(false);
    const html = renderToStaticMarkup(createElement(TrustShield, { receipt: failed, cart }));
    expect(html).toContain("1 failed");
    expect(html).toContain("Total ₹456 is above the active request ₹300 budget.");
    expect(html).not.toContain("✓ Applicable checks passed");
  });
  it("preserves the existing preview gate for empty, over-budget, failed, and busy carts", () => {
    expect(canPreviewCart(cart, receipt, false)).toBe(true);
    expect(canPreviewCart(cart, null, false)).toBe(true);
    expect(canPreviewCart(cart, receipt, true)).toBe(false);
    expect(canPreviewCart(cart, failed, false)).toBe(false);
    expect(canPreviewCart({ ...cart, budget_ok: false }, receipt, false)).toBe(false);
    expect(canPreviewCart({ ...cart, items: [] }, empty, false)).toBe(false);
    expect(canPreviewCart(null, null, false)).toBe(false);
    const html = renderToStaticMarkup(createElement(CartPanel, { cart, receipt: failed, busy: false, onQuantity: noop, onPreview: noop }));
    expect(html).toMatch(/<button[^>]*class="checkout-button"[^>]*disabled=""[^>]*>Preview order/);
    expect(html).toContain("Simulated");
  });
  it("keeps explicit high-value confirmation and review actions", () => {
    const preview: Preview = { total: 2100, items: cart.items, requires_additional_confirmation: true, safety_receipt: receipt };
    const html = renderToStaticMarkup(createElement(PreviewCard, { preview, highValueStage: true, busy: true, onConfirm: noop, onEdit: noop, onCancel: noop }));
    expect(html).toContain("second confirmation");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm high-value order/);
    expect(html).toContain("Edit cart");
    expect(html).toContain("Cancel preview");
  });
});
