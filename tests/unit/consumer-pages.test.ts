import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { budgetRecovery, DiscoverRecovery, MemoryVault, OrderCard, orderStages, reorderPlan } from "../../apps/web/src/components/ConsumerPages";
import type { Cart, OrderView, PreferenceMemory, Profile } from "../../apps/web/src/types";

const noop = () => undefined;
const profile = { budget: 500 } as Profile;
const cart: Cart = { version: 1, restaurant: null, items: [], subtotal: 0, fees: 0, total: 0, budget: 500, request_budget: 300, effective_budget: 300, budget_ok: true, delivery_eta_minutes: null };
const at = "2026-12-27T05:00:00Z";
const order: OrderView = { order_id: "ord_test", restaurant: { id: "R01", name: "Demo kitchen" }, status: "PREPARING", simulated: true, simulation_note: "No real food is being delivered.", items: [{ dish_id: "D0338", name: "Quinoa Salad (Regular)", quantity: 2, line_total: 546 }], total: 546, delivery_eta_minutes: 42, history: ["PLACED", "ACCEPTED", "PREPARING"].map(status => ({ status, at })) };

describe("consumer pages", () => {
  it("only offers a budget raise within the saved cap and never invents another constraint", () => {
    expect(budgetRecovery(cart, profile)).toBe(500);
    expect(budgetRecovery(cart, { ...profile, budget: 1200 })).toBe(800);
    expect(budgetRecovery({ ...cart, request_budget: 500 }, profile)).toBeNull();
    expect(budgetRecovery({ ...cart, request_budget: null }, profile)).toBeNull();
    expect(budgetRecovery(cart, { ...profile, budget: null })).toBeNull();
  });
  it("renders actual search and filters without labeling alternatives exact matches", () => {
    const html = renderToStaticMarkup(createElement(DiscoverRecovery, { query: "curry", filters: "Jain · ₹300 limit · No peanuts", alternatives: true, note: "No exact match under filters", budget: 500, busy: false, onClear: noop, onFilters: noop, onBudget: noop, onGenie: noop }));
    expect(html).toContain("No exact match for");
    expect(html).toContain("Jain · ₹300 limit · No peanuts");
    expect(html).toContain("Other eligible dishes");
    expect(html).toContain("Set request budget to ₹500");
    expect(html).toContain("Ask Genie for alternatives");
  });
  it("requires an explicit browse action after an unmatched Discover search", () => {
    const html = renderToStaticMarkup(createElement(DiscoverRecovery, { query: "dosa", filters: "Vegetarian · ₹200 limit", alternatives: false, note: "No exact match under filters", budget: 800, busy: false, onClear: noop, onFilters: noop, onBudget: noop, onGenie: noop }));
    expect(html).toContain("No unrelated dishes have been substituted");
    expect(html).toContain("Browse other eligible dishes");
    expect(html).not.toContain("Other eligible dishes are shown below");
  });
  it("uses only actual order stages and leaves cancelled future stages pending", () => {
    expect(orderStages(order).map(step => step.reached)).toEqual([true, true, true, false, false]);
    expect(orderStages(order).filter(step => step.active).map(step => step.status)).toEqual(["PREPARING"]);
    const cancelled = { ...order, status: "CANCELLED", history: [{ status: "PLACED", at }, { status: "CANCELLED", at }] };
    expect(orderStages(cancelled).map(step => step.reached)).toEqual([true, false, false, false, false]);
    expect(orderStages(cancelled).some(step => step.active)).toBe(false);
    const html = renderToStaticMarkup(createElement(OrderCard, { order: cancelled, tracking: false, busy: false, cart, onTrack: noop, onCancel: noop, onReorder: noop }));
    expect(html).toContain("Order cancelled");
    expect(html).toContain("Original order total");
    expect(html).not.toContain("ord_test");
  });
  it("reorders exact IDs and original quantities, never names or historical prices", () => {
    expect(reorderPlan(order)).toEqual([{ dish_id: "D0338", quantity: 2 }]);
    expect(reorderPlan({ ...order, items: [{ ...order.items[0]!, dish_id: undefined }] })).toBeNull();
    expect(reorderPlan({ ...order, items: [{ ...order.items[0]!, quantity: 21 }] })).toBeNull();
    expect(reorderPlan({ ...order, items: [...order.items, ...order.items] })).toBeNull();
    const html = renderToStaticMarkup(createElement(OrderCard, { order, tracking: false, busy: false, cart: { ...cart, items: [{ id: "existing", dish_id: "other" } as Cart["items"][number]] }, onTrack: noop, onCancel: noop, onReorder: noop }));
    expect(html).toContain("Empty your current cart before reordering.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>↻ Reorder/);
  });
  it("shows only actual memory status and suggestions, with no fictitious individual delete", () => {
    const memory: PreferenceMemory = { enabled: true, cleared_at: null, data_used: "Delivered orders only.", completed_order_count: 1, suggestions: [{ dish_id: "D1", name: "Dosa", restaurant_name: "Demo kitchen", price: 200, explanation: "Ordered once" }], unavailable: [] };
    const render = (value: PreferenceMemory | null) => renderToStaticMarkup(createElement(MemoryVault, { memory: value, busy: false, onToggle: noop, onClear: noop }));
    expect(render(memory)).toContain('aria-checked="true"');
    expect(render(memory)).toContain("Dosa");
    expect(render(memory)).toContain("Clear learned memory");
    expect(render({ ...memory, enabled: false })).not.toContain("Dosa");
    expect(render({ ...memory, enabled: false })).toContain('aria-checked="false"');
    expect(render(null)).toContain("Unavailable");
    expect(render(null)).not.toContain('role="switch"');
  });
});
