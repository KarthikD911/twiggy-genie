import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cardAddBlock, cardSwitchBlock, previewMatchesCart, rememberedDish, quickReplies, traceSummary, restoreTurnTraces } from "../../apps/web/src/chat-presentation";
import { GenieDishCards, InlineTrace, QuickReplies } from "../../apps/web/src/components/GenieTurn";
import type { Cart, ChatMessage, Profile, Recommendation, ToolTrace } from "../../apps/web/src/types";

const profile: Profile = { display_name: "Eval", email: "eval@example.invalid", diet: "veg", allergens: ["peanut"], budget: 500, city: "Bengaluru", address: "Eval address" };
const cart: Cart = { version: 1, restaurant: null, items: [], total: 0, subtotal: 0, fees: 0, budget: 500, request_budget: 300, effective_budget: 300, request_exclude_allergens: ["tree_nut"], budget_ok: true, delivery_eta_minutes: null };
const dish: Recommendation = { dish_id: "D001", name: "Masala Dosa", restaurant_id: "R001", restaurant_name: "Test restaurant", price: 228, rating: 4.2, spice_level: 2, veg_type: "veg", jain_friendly: true, allergens: ["soy"], delivery_eta_minutes: 25, is_open: true, explanation: "Verified catalogue option." };
const tools: ToolTrace[] = [{ name: "search_restaurants", status: "started", summary: "Searching", input_summary: '{"query":"dosa"}' }, { name: "search_restaurants", status: "succeeded", summary: "Found 1 restaurant", result_summary: '{"ok":true}', duration_ms: 300 }];
const noop = () => undefined;
const markup = (items: Recommendation[], currentCart = cart, historical = false) => renderToStaticMarkup(createElement(GenieDishCards, { items, cart: currentCart, profile, busy: false, historical, onAdd: noop, onQuantity: noop, onSwitch: noop }));

describe("Phase 2 generative chat UI", () => {
  it("renders only open verified dish cards with grounded values, explicit photo labels and exact IDs kept distinct", () => {
    const html = markup([dish, { ...dish, dish_id: "D002", price: 286 }, { ...dish, dish_id: "D003", name: "Closed", is_open: false }]);
    expect(html).toContain("Masala Dosa");
    expect(html).toContain("₹228");
    expect(html).toContain("₹286");
    expect(html).toContain("~25 min · simulated");
    expect(html).toContain("Listed allergens: soy");
    expect(html).toContain("Illustrative");
    expect(html).not.toContain("Closed");
    expect(html.match(/class="genie-add"/g)).toHaveLength(2);
  });
  it("does not allow a preview from an earlier cart version, even with an identical total", () => {
    const preview = { cart_version: 1, total: 228, items: [] };
    const current = { ...cart, total: 228 };
    expect(previewMatchesCart(preview, current)).toBe(true);
    expect(previewMatchesCart(preview, { ...current, version: 2 })).toBe(false);
    expect(previewMatchesCart(preview, { ...current, total: 286 })).toBe(false);
    expect(previewMatchesCart({ ...preview, cart_version: undefined }, current)).toBe(false);
    expect(previewMatchesCart(preview, null)).toBe(false);
  });
  it("uses existing cart totals, both diet layers, combined exclusions and restaurant restrictions", () => {
    expect(cardAddBlock(dish, cart, profile)).toBeNull();
    expect(cardAddBlock({ ...dish, allergens: ["peanut"] }, cart, profile)).toContain("allergen");
    expect(cardAddBlock({ ...dish, allergens: ["tree_nut"] }, cart, profile)).toContain("allergen");
    expect(cardAddBlock({ ...dish, veg_type: "nonveg" }, cart, profile)).toContain("diet");
    expect(cardAddBlock({ ...dish, jain_friendly: false }, { ...cart, request_diet: "jain" }, profile)).toContain("diet");
    expect(cardAddBlock(dish, { ...cart, total: 228 }, profile)).toContain("budget");
    expect(cardAddBlock(dish, { ...cart, restaurant: { id: "R002", name: "Other", is_open: true } }, profile)).toContain("another restaurant");
    expect(cardAddBlock({ ...dish, is_open: undefined }, cart, profile)).toContain("unavailable");
  });
  it("renders cart quantity from exact dish ID, blocks the plus, leaves decrease enabled, and keeps historical cards interactive", () => {
    const filled = { ...cart, total: 228, items: [{ id: "cart-id", dish_id: dish.dish_id, name: dish.name, quantity: 1, unit_price: dish.price, line_total: dish.price, veg_type: dish.veg_type, jain_friendly: true, allergens: dish.allergens }] };
    const html = markup([dish], filled);
    expect(html).toMatch(/<button[^>]*aria-label="Decrease Masala Dosa quantity"[^>]*>−/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Increase Masala Dosa quantity"[^>]*>\+/);
    const earlier = markup([dish], filled, true);
    expect(earlier).toContain("Saved snapshot");
    expect(earlier).toContain("Decrease Masala Dosa quantity");
    expect(earlier).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Increase Masala Dosa quantity"/);
    const raised = markup([dish], { ...filled, request_budget: 500, effective_budget: 500 }, true);
    expect(raised).toMatch(/<button type="button" aria-label="Increase Masala Dosa quantity"/);
    expect(markup([dish], cart, true)).toContain("+ Add");
    expect(markup([{ ...dish, allergens: ["peanut"] }], cart, true)).toContain("Contains an excluded allergen");
    expect(markup([dish], { ...cart, request_diet: "jain" }, true)).toContain("+ Add");
    expect(markup([{ ...dish, jain_friendly: false }], { ...cart, request_diet: "jain" }, true)).toContain("Does not match your current diet");
    expect(cardAddBlock(dish, { ...filled, items: [{ ...filled.items[0]!, unit_price: 80 }] }, profile)).toContain("budget");
  });
  it("offers explicit single-line restaurant switches only when the replacement is eligible", () => {
    const filled: Cart = { ...cart, restaurant: { id: "R002", name: "Other", is_open: true }, total: 272,
      items: [{ id: "old", dish_id: "D002", name: "Rice", quantity: 1, unit_price: 272, line_total: 272, veg_type: "veg", jain_friendly: false, allergens: [] }] };
    expect(cardSwitchBlock(dish, filled, profile)).toBeNull();
    expect(markup([dish], filled, true)).toContain("Switch cart");
    expect(cardSwitchBlock({ ...dish, price: 301 }, filled, profile)).toContain("budget");
    expect(cardSwitchBlock({ ...dish, allergens: ["tree_nut"] }, filled, profile)).toContain("allergen");
    expect(cardSwitchBlock({ ...dish, is_open: false }, filled, profile)).toContain("unavailable");
    expect(cardSwitchBlock({ ...dish, jain_friendly: false }, { ...filled, request_diet: "jain" }, profile)).toContain("diet");
    const multiple = { ...filled, items: [...filled.items, { ...filled.items[0]!, id: "other" }] };
    expect(markup([dish], multiple, true)).not.toContain("Switch cart");
    expect(markup([dish], multiple, true)).toContain("remove extra cart items");
  });
  it("labels memory only when the server delivered-order provenance is present", () => {
    expect(rememberedDish(dish)).toBe(false);
    expect(markup([dish])).not.toContain("Remembered from past orders");
    expect(markup([{ ...dish, explanation: "Ordered 2 times in delivered orders. Current price rechecked." }])).toContain("Remembered from past orders");
  });
  it("offers read-only follow-up options for nutrition, no-match and clarification, never confirmation chips", () => {
    const nutrition = "The catalogue does not include nutrition information, so I cannot verify that nutrition target. Would you like meal options instead?";
    expect(quickReplies(nutrition)).toHaveLength(4);
    expect(quickReplies("I couldn’t find a verified match for budget ₹300.")).toHaveLength(3);
    expect(quickReplies("What kind of food would you like?")).toHaveLength(4);
    expect(quickReplies("Confirm this preview?")).toEqual([]);
    expect(quickReplies("What quantity should I add?")).toEqual([]);
    expect(renderToStaticMarkup(createElement(QuickReplies, { content: nutrition, busy: true, onReply: noop }))).toContain("disabled");
    expect(quickReplies(nutrition).every((reply) => !/confirm|approve|place order|raise|remove|add to cart/i.test(reply.message))).toBe(true);
  });
  it("reports real completion/failure counts, distinguishes MCP from direct search, and does not invent verification", () => {
    expect(traceSummary(tools)).toMatchObject({ completed: 1, failed: 0, running: 0, label: "Verified via MCP" });
    expect(traceSummary(tools.slice(0, 1))).toMatchObject({ running: 1, label: "Tool activity in progress" });
    expect(traceSummary([{ name: "catalogue_search", status: "succeeded", summary: "Done" }]).label).toBe("Verified catalogue search");
    const failed = [...tools, { name: "place_order", status: "failed", summary: "Blocked" }];
    expect(traceSummary(failed)).toMatchObject({ failed: 1, label: "Tool activity · issues reported" });
    expect(renderToStaticMarkup(createElement(InlineTrace, { events: tools }))).toContain("Input summary");
    expect(renderToStaticMarkup(createElement(InlineTrace, { events: tools, interrupted: true }))).not.toContain("Verified via MCP");
    expect(renderToStaticMarkup(createElement(InlineTrace, { hasCards: true }))).toContain("tool trace not retained");
    expect(renderToStaticMarkup(createElement(InlineTrace, { events: [] }))).not.toContain("Verified via MCP");
  });
  it("restores only exact same-session conversation prefixes, never reassigning a trace after mismatched history", () => {
    const rows: ChatMessage[] = [{ role: "user", content: "Find dosa" }, { role: "assistant", content: "Here are dishes", recommendations: [dish] }];
    const previous = [rows[0]!, { ...rows[1]!, trace: tools }];
    expect(restoreTurnTraces(rows, previous)[1]?.trace).toEqual(tools);
    expect(restoreTurnTraces([{ role: "user", content: "Find paneer" }, rows[1]!], previous)[1]?.trace).toBeUndefined();
  });
});
