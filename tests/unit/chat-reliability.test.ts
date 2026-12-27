import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@twiggy/database";
import type { GenieEvent } from "../../apps/server/src/genie/orchestrator.ts";
import { emptyConversationState, type ConversationConstraints, type ConversationState } from "../../apps/server/src/genie/state.ts";
import { isReadOnlyFoodRequest, mergeConstraints } from "../../apps/server/src/genie/constraints.ts";
import { applyConstraintArgs, recommendationMeetsConstraints, rankGenieRecommendations, type VerifiedRecommendation } from "../../apps/server/src/genie/grounding.ts";
import { parseBudgetRupees, parseRequestBudgetRaise, parseRequestDietChange, isRequestBudgetReset } from "../../apps/server/src/genie/language.ts";

import { AppError } from "../../apps/server/src/errors.ts";

const mocks = vi.hoisted(() => ({
  stored: { state: {} as unknown, status: "UNDERSTANDING" },
  messages: [] as Array<{ role: string; content: string; toolActivity?: unknown }>,
  request: { requestBudgetPaise: null as number | null, requestExcludeAllergens: [] as string[], requestDiet: null as string | null, activeConversationId: "test" },
  search: vi.fn(),
  toolResponse: null as unknown,
  toolHandler: null as null | ((name: string) => unknown),
  catalogue: vi.fn(),
  provider: vi.fn(),
}));

vi.mock("../../apps/server/src/genie/conversations.js", () => ({
  getOrCreateConversation: async () => ({ id: "test", ...mocks.stored }),
  readState: (value: unknown) => value,
  saveConversationState: async (_db: unknown, _id: string, status: string, state: unknown) => { mocks.stored = { state, status }; },
  appendMessage: async (_db: unknown, _id: string, role: string, content: string, toolActivity?: unknown) => {
    mocks.messages.push({ role, content, toolActivity });
  },
  listConversationMessages: async () => mocks.messages,
}));
vi.mock("../../apps/server/src/auth/profile.js", () => ({
  getProfile: async () => ({ city: "Bengaluru", diet: "veg", allergens: [], budget: 500 }),
}));
vi.mock("../../apps/server/src/commerce/cart-constraints.js", () => ({
  syncCartRequestConstraints: async (_db: unknown, _user: string, _id: string, constraints: ConversationConstraints, message: string) => {
    const raised = parseRequestBudgetRaise(message);
    if (raised !== undefined) mocks.request.requestBudgetPaise = raised * 100;
    else if (constraints.maxBudgetRupees !== undefined) mocks.request.requestBudgetPaise = Math.min(
      mocks.request.requestBudgetPaise ?? Infinity, constraints.maxBudgetRupees * 100);
    if (constraints.dietHint) mocks.request.requestDiet = constraints.dietHint;
    mocks.request.requestExcludeAllergens = [...new Set([...mocks.request.requestExcludeAllergens, ...(constraints.excludeAllergens ?? [])])];
    const diet = parseRequestDietChange(message);
    if (diet !== undefined) mocks.request.requestDiet = diet;
    if (isRequestBudgetReset(message)) mocks.request.requestBudgetPaise = null;
    return mocks.request;
  },
}));
vi.mock("../../apps/server/src/commerce/menu.js", () => ({
  getSmartBasketCatalogue: mocks.catalogue,
  getDishOfferForUser: vi.fn(),
}));
vi.mock("../../apps/server/src/commerce/cart.js", () => ({
  viewCart: async () => ({ total: 272, items: [{}], budget: 500,
    request_diet: mocks.request.requestDiet, effective_diet: mocks.request.requestDiet === "jain" ? "jain" : "veg",
    request_budget: mocks.request.requestBudgetPaise == null ? null : mocks.request.requestBudgetPaise / 100,
    effective_budget: Math.min(500, (mocks.request.requestBudgetPaise ?? 50000) / 100),
    budget_ok: mocks.request.requestBudgetPaise! >= 27200 }),
}));
vi.mock("../../apps/server/src/commerce/preference-memory.js", () => ({
  getPreferenceMemory: async () => ({ enabled: false, data_used: "none" }),
  formatPreferenceMemoryMessage: () => "No memory",
}));
vi.mock("../../apps/server/src/genie/mcp-client.js", () => ({
  withGenieMcpClient: async (_token: string, fn: (client: unknown) => unknown) => fn({}),
  listGenieTools: async () => [{ name: "search_restaurants" }],
  callGenieTool: async (_client: unknown, name: string, args: Record<string, unknown>) => {
    mocks.search(name, args);
    if (mocks.toolHandler) return mocks.toolHandler(name);
    if (mocks.toolResponse instanceof Error) throw mocks.toolResponse;
    if (mocks.toolResponse) return mocks.toolResponse;
    const dessert = args.cuisine === "Desserts";
    const card = { id: dessert ? "D2" : "D1", name: dessert ? "Rasmalai" : "Fried Rice", price: dessert ? 148 : 228,
      spice_level: dessert ? 0 : 5, veg_type: "veg", jain_friendly: dessert, allergens: [], delivery_eta_minutes: 30 };
    return { isError: false, structured: { ok: true, data: { restaurants: [{ id: "R1", name: "Test Kitchen", cuisine: dessert ? "Desserts" : "Chinese", is_open: true, rating: 4, dishes: [card] }] } } };
  },
}));
import { runGenieTurn } from "../../apps/server/src/genie/orchestrator.ts";

describe("chat reliability", () => {
  beforeEach(() => {
    mocks.stored = { state: emptyConversationState(), status: "UNDERSTANDING" };
    mocks.messages.length = 0;
    mocks.request = { requestBudgetPaise: null, requestExcludeAllergens: [], requestDiet: null, activeConversationId: "test" };
    mocks.search.mockReset();
    mocks.toolResponse = null;
    mocks.toolHandler = null;
    mocks.catalogue.mockReset().mockResolvedValue({ candidates: [] });
    mocks.provider.mockReset();
  });
  async function turn(message: string, tryCartMutation = false, failure?: AppError) {
    const events: GenieEvent[] = [];
    mocks.provider.mockReset();
    mocks.provider.mockResolvedValueOnce({ text: "", toolCalls: [...(tryCartMutation ? [{ id: "bad", name: "add_to_cart", arguments: '{"dish_id":"D1"}' }] : []), { id: "t", name: "search_restaurants", arguments: "{}" }] })
      .mockResolvedValueOnce({ text: "Here are some options", toolCalls: [] });
    if (failure) mocks.provider.mockReset().mockRejectedValue(failure);
    const result = await runGenieTurn({ db: {} as Database, userId: "user", bearerToken: "test",
      conversationId: "test", message, provider: { name: "mock", streamTurn: mocks.provider }, emit: (event) => events.push(event) });
    return { result, done: events.find((event) => event.type === "done"), events };
  }

  it("returns verified comfort dinner cards for the exact reported message, without requiring model calls or cart mutations", async () => {
    const base = { dish_id: "D1", name: "Dal Rice", restaurant_id: "R1", restaurant_name: "Test Kitchen",
      cuisine: "North Indian", price: 228, rating: 4.3, restaurant_rating: 4.2, delivery_eta_minutes: 30,
      spice_level: 2, veg_type: "veg", jain_friendly: false, allergens: [], is_open: true };
    mocks.catalogue.mockResolvedValue({ candidates: [
      base, { ...base, dish_id: "D2", name: "Rasmalai", cuisine: "Desserts" },
      { ...base, dish_id: "D3", name: "Paneer", price: 501 },
      { ...base, dish_id: "D4", is_open: false },
      { ...base, dish_id: "D5", veg_type: "nonveg" },
    ] });
    const { result, done, events } = await turn("I want comforting and healthy dinner under 500");
    expect(result.status).toBe("RECOMMENDING");
    expect(done?.recommendations.map(card => card.dish_id)).toEqual(["D1"]);
    expect(result.message).toContain("not verified healthy choices");
    expect(result.message).toContain("nutritional information");
    expect(mocks.catalogue).toHaveBeenCalledWith(expect.anything(), "user", expect.objectContaining({ budget: 500 }));
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
    expect(events.some(event => event.type === "tool" && event.name === "catalogue_search" && event.status === "succeeded")).toBe(true);
    expect(mocks.messages.at(-1)?.toolActivity).toEqual({ recommendations: done?.recommendations });
  });

  it("keeps existing request limits and allergens, and explains a lower active budget", async () => {
    mocks.request.requestBudgetPaise = 30000;
    mocks.request.requestExcludeAllergens = ["peanut"];
    const base = { dish_id: "D1", name: "Dal", restaurant_id: "R1", restaurant_name: "Kitchen", cuisine: "North Indian",
      price: 200, rating: 4, restaurant_rating: 4, delivery_eta_minutes: 30, spice_level: 2, veg_type: "veg", jain_friendly: false, allergens: [], is_open: true };
    mocks.catalogue.mockResolvedValue({ candidates: [base, {...base, dish_id: "D2", price: 400},
      {...base, dish_id: "D3", allergens: ["peanut"]}] });
    const { result, done } = await turn("Something healthy under 500");
    expect(done?.recommendations.map(card => card.dish_id)).toEqual(["D1"]);
    expect(result.message).toContain("current effective budget is ₹300, not ₹500");
    expect(mocks.request.requestBudgetPaise).toBe(30000);
  });

  it("does not invent results when catalogue lookup fails", async () => {
    mocks.catalogue.mockRejectedValue(new Error("unavailable"));
    const { result, done, events } = await turn("I want comforting and healthy dinner under 500");
    expect(result.message).toContain("couldn’t load the catalogue");
    expect(done?.recommendations).toEqual([]);
    expect(events.some(event => event.type === "error" && event.error === "CATALOGUE_UNAVAILABLE")).toBe(true);
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it("asks permission to omit a numeric nutrition constraint without changing the INR budget", async () => {
    const { result, done } = await turn("Find dinner under 500 calories");
    expect(result.status).toBe("NEEDS_CLARIFICATION");
    expect(result.message).toContain("cannot verify that nutrition target");
    expect(done?.recommendations).toEqual([]);
    expect(mocks.request.requestBudgetPaise).toBeNull();
    expect(mocks.catalogue).not.toHaveBeenCalled();
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it("recognizes short searches and preserves exact compound dish names", () => {
    const old = { query: "dosa", cuisine: "South Indian", minSpiceLevel: 3, excludeAllergens: ["peanut"] };
    expect(mergeConstraints(old, "paneer biryani under ₹300")).toMatchObject({ query: "paneer biryani", excludeAllergens: ["peanut"] });
    expect(mergeConstraints(old, "paneer biryani under ₹300").minSpiceLevel).toBeUndefined();
    expect(isReadOnlyFoodRequest("More options")).toBe(true);
    expect(isReadOnlyFoodRequest("Anything cheaper?")).toBe(true);
    expect(isReadOnlyFoodRequest("Add dosa to the cart")).toBe(false);
    expect(isReadOnlyFoodRequest("Yes, place the order")).toBe(false);
  });

  it("recovers a read-only search after temporary provider failure, but not a quota block or mutation", async () => {
    const failure = new AppError(502, "LLM_PROVIDER_ERROR", "Unavailable", { provider_status: 503 });
    const result = await turn("Find Chinese food", false, failure);
    expect(result.done?.recommendations.map((card) => card.dish_id)).toEqual(["D1"]);
    expect(result.result.message).toContain("searched the catalogue directly");
    const calls = mocks.search.mock.calls.length;
    const quota = await turn("Find Chinese food", false, new AppError(502, "LLM_PROVIDER_ERROR", "HTTP 429", { provider_status: 429 }));
    expect(quota.done?.recommendations).toEqual([]);
    expect(quota.events.some((event) => event.type === "error" && event.details?.provider_status === 429)).toBe(true);
    await turn("Add D1 to cart", false, failure);
    expect(mocks.search).toHaveBeenCalledTimes(calls);
  });

  it("ranks verified distinct dishes and applies the total quantity budget", () => {
    const base: VerifiedRecommendation = { dish_id: "D1", name: "Fried Rice", restaurant_id: "R1", restaurant_name: "Kitchen", price: 120, rating: 4, delivery_eta_minutes: 30, spice_level: 3, veg_type: "veg", jain_friendly: false, allergens: [], is_open: true, explanation: "" };
    const cards = [base, {...base, dish_id: "D2", name: "Fried Rice (Regular)"}, {...base, dish_id: "D3", name: "Noodles"}, {...base, dish_id: "D4", name: "Dal", is_open: false}, {...base, dish_id: "D5", name: "Curry", price: 200}];
    expect(rankGenieRecommendations(cards, { maxBudgetRupees: 300, quantity: 2 }, 2).map(card => card.dish_id)).toEqual(["D1", "D3"]);
  });

  it("resets a Jain request deterministically and does not call the provider for settings", async () => {
    mocks.request.requestDiet = "jain";
    const { result } = await turn("Reset the active diet");
    expect(mocks.request.requestDiet).toBeNull();
    expect(result.message).toContain("Using your saved diet");
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
    expect(result.state.constraints.dietHint).toBe("veg");
  });

  it("changes search filters on a new meal, preserving safety constraints and relative follow-ups", () => {
    const spicy = mergeConstraints({}, "I'm vegetarian and allergic to peanuts. Find something spicy under ₹300.");
    const dessert = mergeConstraints(spicy, "Find a dessert under ₹150.");
    expect(dessert).toMatchObject({ cuisine: "Desserts", maxBudgetRupees: 150, excludeAllergens: ["peanut"], dietHint: "veg" });
    expect(dessert.minSpiceLevel).toBeUndefined();
    expect(dessert.query).toBeUndefined();
    const chinese = mergeConstraints(dessert, "Give me Chinese food recommendations");
    expect(chinese.cuisine).toBe("Chinese");
    expect(chinese.maxBudgetRupees).toBe(150);
    expect(mergeConstraints(spicy, "Make it less spicy")).toMatchObject({ spicePreference: 2 });
    expect(mergeConstraints(spicy, "Make it less spicy").minSpiceLevel).toBeUndefined();
    const mild = mergeConstraints(spicy, "Find something not spicy");
    expect(mild.minSpiceLevel).toBeUndefined();
    expect(applyConstraintArgs("search_restaurants", { min_spice_level: 4, max_spice_level: 5 }, mild)).toMatchObject({ max_spice_level: 1 });
    expect(recommendationMeetsConstraints({ name: "Curry", price: 200, delivery_eta_minutes: 20, spice_level: 5, veg_type: "veg", allergens: [] }, mild)).toBe(false);
    expect(mergeConstraints({query: "dosa", maxEtaMinutes: 30}, "Find a dessert under ₹150.")).not.toHaveProperty("maxEtaMinutes");
  });

  it.each([
    "please show me all desserts",
    "show all of the available desserts",
    "all desserts",
    "all desserts under ₹300",
    "show me all the dessert options",
  ])("treats %s as a fresh category browse, not a literal dish name", async (message) => {
    mocks.request.requestBudgetPaise = 30000;
    mocks.request.requestExcludeAllergens = ["shellfish"];
    mocks.stored.state = { ...emptyConversationState(), constraints: {
      query: "dosa", cuisine: "South Indian", minSpiceLevel: 3, maxEtaMinutes: 20,
    } };
    const { result, done } = await turn(message);
    expect(result.state.constraints).toMatchObject({
      cuisine: "Desserts", maxBudgetRupees: 300, excludeAllergens: ["shellfish"], dietHint: "veg",
    });
    expect(result.state.constraints).not.toHaveProperty("query");
    expect(result.state.constraints).not.toHaveProperty("minSpiceLevel");
    expect(result.state.constraints).not.toHaveProperty("maxEtaMinutes");
    expect(done?.recommendations.map(card => card.dish_id)).toEqual(["D2"]);
    expect(mocks.search.mock.calls[0]?.[1]).toMatchObject({
      cuisine: "Desserts", max_price: 300, exclude_allergens: ["shellfish"], diet: "veg", is_open: true,
    });
    expect(mocks.search.mock.calls[0]?.[1]).not.toHaveProperty("query");
    expect(mocks.search.mock.calls.map(([name]) => name)).toEqual(["search_restaurants"]);
  });

  it("keeps a named dish and unknown dish targets when browsing all options", () => {
    expect(mergeConstraints({}, "Show me all paneer biryani under ₹300")).toMatchObject({ query: "paneer biryani", maxBudgetRupees: 300 });
    expect(mergeConstraints({}, "Show me all sushi under ₹300")).toMatchObject({ query: "sushi", maxBudgetRupees: 300 });
    expect(mergeConstraints({}, "Show me all Chinese dishes")).toEqual({ cuisine: "Chinese" });
    expect(mergeConstraints({}, "Show me all Jain desserts without peanuts")).toMatchObject({ cuisine: "Desserts", dietHint: "jain", excludeAllergens: ["peanut"] });
    expect(mergeConstraints({}, "Show me all Jain desserts without peanuts")).not.toHaveProperty("query");
  });

  it("uses cuisine and Jain eligibility from actual catalogue data", () => {
    const c = mergeConstraints({}, "Find a Jain dessert under ₹150");
    expect(applyConstraintArgs("search_restaurants", { query: "dessert", diet: "nonveg" }, c))
      .toMatchObject({ cuisine: "Desserts", diet: "jain", max_price: 150, is_open: true });
    const base = { name: "Rasmalai", cuisine: "Desserts", price: 148, delivery_eta_minutes: 30, spice_level: 0, veg_type: "veg" };
    expect(recommendationMeetsConstraints({ ...base, jain_friendly: false }, c)).toBe(false);
    expect(recommendationMeetsConstraints({ ...base, jain_friendly: true }, c)).toBe(true);
    expect(recommendationMeetsConstraints({ ...base, cuisine: "Chinese", jain_friendly: true }, c)).toBe(false);
  });

  it("does not interpret ETA as money or negated budget changes as consent", () => {
    expect(parseBudgetRupees("Find dosa within 30 minutes")).toBeUndefined();
    expect(parseRequestBudgetRaise("Don't raise the request budget to ₹500.")).toBeUndefined();
    expect(parseRequestBudgetRaise("Increase my budget to 500.")).toBe(500);
    expect(parseBudgetRupees("Find dosa under ₹1,200")).toBe(1200);
    expect(parseBudgetRupees("Find lunch under Rs. 250.50")).toBe(250.5);
    expect(parseBudgetRupees("Find dosa within 30 मिनट")).toBeUndefined();
    expect(parseRequestBudgetRaise("Increase my budget to ₹1,200.50")).toBe(1200.5);
  });

  it("blocks a model cart mutation during a read-only meal search", async () => {
    const response = await turn("Find a dessert under ₹150.", true);
    expect(mocks.search.mock.calls.map(([name]) => name)).toEqual(["search_restaurants"]);
    expect(response.done?.recommendations.map((card) => card.dish_id)).toEqual(["D2"]);
    expect(response.events.some((event) => event.type === "tool" && event.error === "RECOMMENDATION_ONLY")).toBe(true);
  });

  it("persists final cards by turn and acknowledges budget directly without model or MCP search", async () => {
    const first = await turn("Something spicy under ₹300.");
    expect(first.done?.recommendations.map((card) => card.dish_id)).toEqual(["D1"]);
    expect(mocks.messages.at(-1)?.toolActivity).toEqual({ recommendations: first.done?.recommendations });
    const second = await turn("Find a dessert under ₹150.");
    expect(second.done?.recommendations.map((card) => card.dish_id)).toEqual(["D2"]);
    expect(mocks.search.mock.calls.at(-1)?.[1]).toMatchObject({ cuisine: "Desserts", budget: 150, max_price: 150 });
    expect(mocks.search.mock.calls.at(-1)?.[1]).not.toHaveProperty("min_spice_level");
    const searches = mocks.search.mock.calls.length;
    const changed = await turn("Raise the request budget to ₹500.");
    expect(changed.result.message).toContain("Request budget updated to ₹500");
    expect(changed.result.message).toContain("Your cart is ₹272");
    expect(changed.done?.recommendations).toEqual([]);
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.search).toHaveBeenCalledTimes(searches);
    const chinese = await turn("Give me Chinese food recommendations");
    expect(chinese.done?.recommendations.map((card) => card.dish_id)).toEqual(["D1"]);
    expect(mocks.search.mock.calls.at(-1)?.[1]).toMatchObject({ cuisine: "Chinese", budget: 500 });
    expect((mocks.stored.state as ConversationState).constraints.minSpiceLevel).toBeUndefined();
    expect(mocks.messages.filter((row) => row.role === "assistant").map((row) => row.toolActivity))
      .toEqual([first, second, changed, chinese].map((entry) => ({ recommendations: entry.done?.recommendations })));
  });
  it("recognizes Hinglish, Hindi voice text, spelling aliases, cuisine-only requests and explicit switches", () => {
    expect(isReadOnlyFoodRequest("Kuch teekha aur chatpata under ₹300")).toBe(true);
    expect(isReadOnlyFoodRequest("मुझे ३०० रुपये के अंदर डोसा चाहिए")).toBe(true);
    expect(isReadOnlyFoodRequest("What should I order?")).toBe(true);
    expect(isReadOnlyFoodRequest("order something spicy under 300")).toBe(false);
    expect(isReadOnlyFoodRequest("Order from Spice House 7, whatever they recommend")).toBe(false);
    expect(isReadOnlyFoodRequest("I want to order something you recommend")).toBe(false);
    expect(mergeConstraints({ cuisine: "Desserts", query: "rasmalai", minSpiceLevel: 3 }, "What about noodels?")).toEqual({ query: "noodles" });
    expect(mergeConstraints({ query: "dosa", cuisine: "South Indian" }, "Chinese")).toEqual({ cuisine: "Chinese" });
    expect(mergeConstraints({}, "मुझे ३०० रुपये के अंदर डोसा चाहिए")).toMatchObject({ query: "dosa", maxBudgetRupees: 300 });
    expect(mergeConstraints({}, "Find Thai food")).toMatchObject({ cuisine: "Thai" });
    expect(mergeConstraints({}, "Find biriyani")).toMatchObject({ query: "biryani" });
  });

  const candidate = (id: string, extra = {}) => ({ dish_id: id, name: "Dosa", restaurant_id: "R1", restaurant_name: "Kitchen", cuisine: "South Indian",
    price: 200, rating: 4, restaurant_rating: 4, spice_level: 1, veg_type: "veg", jain_friendly: true, allergens: [], delivery_eta_minutes: 25, is_open: true, ...extra });

  it.each(["Find me sushi under ₹300.", "I want sushi", "What about sushi?", "sushi", "Find chicken sushi", "chicken sushi without peanuts", "mujhe sushi chahiye", "Find me a healthy sushi dinner under ₹300", "Find me quail tacos under ₹300", "Find set dosa under ₹300"])("does not substitute unrelated dishes for %s", async (message) => {
    mocks.request.requestExcludeAllergens = ["peanut"];
    mocks.stored.state = { ...emptyConversationState(), constraints: { query: "rice", cuisine: "Chinese", minSpiceLevel: 3 } };
    mocks.catalogue.mockResolvedValue({ candidates: [
      candidate("dosa", { name: "Masala Dosa" }),
      candidate("rice", { name: "Jeera Rice", restaurant_name: "Sushi House" }),
      candidate("chicken", { name: "Chicken Curry" }),
    ] });
    const { result, done } = await turn(message);
    expect(done?.recommendations).toEqual([]);
    expect(result.message).toContain("couldn’t find a verified match");
    const query = message.includes("set dosa") ? "set dosa" : message.includes("quail tacos") ? "quail tacos" : message.includes("chicken sushi") ? "chicken sushi" : "sushi";
    expect(result.state.constraints).toMatchObject({ query, excludeAllergens: ["peanut"] });
    expect(result.message).toContain(query);
    expect(result.state.constraints).not.toHaveProperty("cuisine");
    expect(mocks.search.mock.calls.some(([name]) => ["add_to_cart", "place_order"].includes(name))).toBe(false);
  });

  it("can recommend a previously unrecognized dish only if verified and eligible", async () => {
    mocks.request.requestExcludeAllergens = ["peanut"];
    mocks.catalogue.mockResolvedValue({ candidates: [
      candidate("valid", { name: "Avocado Sushi" }), candidate("expensive", { name: "Sushi", price: 301 }),
      candidate("allergen", { name: "Sushi", allergens: ["peanut"] }), candidate("closed", { name: "Sushi", is_open: false }),
      candidate("wrong", { name: "Jeera Rice" }),
    ] });
    expect((await turn("Find me sushi under ₹300")).done?.recommendations.map(card => card.dish_id)).toEqual(["valid"]);
  });

  it("keeps a complete named target on follow-up, then permits explicit alternatives or a fresh search", async () => {
    mocks.catalogue.mockResolvedValue({ candidates: [
      candidate("dosa", { name: "Masala Dosa" }), candidate("rice", { name: "Jeera Rice" }),
    ] });
    expect((await turn("Find sushi under ₹300")).done?.recommendations).toEqual([]);
    expect((await turn("More options")).done?.recommendations).toEqual([]);
    expect((await turn("Find dosa")).done?.recommendations.map(card => card.dish_id)).toEqual(["dosa"]);
    expect((await turn("Show other eligible dishes")).done?.recommendations).toHaveLength(2);
  });

  it("rejects name substrings and partial compound matches, while accepting genuine menu variations", () => {
    expect(recommendationMeetsConstraints(candidate("tea", { name: "Steak" }), { query: "tea" })).toBe(false);
    expect(recommendationMeetsConstraints(candidate("chicken", { name: "Chicken Curry" }), { query: "chicken sushi" })).toBe(false);
    expect(recommendationMeetsConstraints(candidate("real", { name: "Chicken Dum Biryani (Large)" }), { query: "chicken biryani" })).toBe(true);
  });

  it("recovers zero/mismatched MCP results through the actual eligible catalogue, retaining all hard filters", async () => {
    mocks.request.requestExcludeAllergens = ["peanut"];
    mocks.catalogue.mockResolvedValue({ candidates: [candidate("good"), candidate("bad-budget", { price: 301 }),
      candidate("bad-allergen", { allergens: ["peanut"] }), candidate("bad-spice", { spice_level: 4 }),
      candidate("bad-eta", { delivery_eta_minutes: 31 }), candidate("wrong-name", { name: "Idli" }), candidate("closed", { is_open: false })] });
    const { done, result, events } = await turn("Find mild dosa under ₹300 within 30 minutes");
    expect(done?.recommendations.map(card => card.dish_id)).toEqual(["good"]);
    expect(result.message).toContain("checked the eligible catalogue directly");
    expect(events.some(event => event.type === "tool" && event.name === "catalogue_search" && event.status === "succeeded")).toBe(true);
  });

  it("rejects missing safety and price fields in MCP results, and does not invent zero price or allergens", async () => {
    mocks.toolResponse = { isError: false, structured: { ok: true, data: { restaurants: [{ id: "R1", name: "Kitchen", cuisine: "South Indian", is_open: true, dishes: [
      { id: "bad", name: "Dosa", veg_type: "veg", spice_level: 2, jain_friendly: true, delivery_eta_minutes: 25 }
    ] }] } } };
    mocks.catalogue.mockResolvedValue({ candidates: [candidate("real")] });
    const { done } = await turn("Find dosa");
    expect(done?.recommendations.map(card => card.dish_id)).toEqual(["real"]);
    expect(done?.recommendations[0]?.price).toBe(200);
  });

  it("recovers authenticated read-only tool connection failures, but never repeats an action", async () => {
    mocks.toolResponse = new Error("connection lost");
    mocks.catalogue.mockResolvedValue({ candidates: [candidate("real")] });
    const caught = await turn("Find dosa");
    expect(caught.done?.recommendations.map(card => card.dish_id)).toEqual(["real"]);
    expect(caught.events.some(event => event.type === "tool" && event.status === "failed")).toBe(true);
    const count = mocks.catalogue.mock.calls.length;
    await turn("Add D1 to cart");
    expect(mocks.catalogue.mock.calls.length).toBe(count);
  });

  it("does not repeat already shown dishes across more-options turns; other dishes clears only dish/cuisine preferences", async () => {
    mocks.catalogue.mockResolvedValue({ candidates: Array.from({ length: 8 }, (_, i) => candidate(`D${i}`)) });
    const first = await turn("Find mild dosa under ₹300 within 30 minutes");
    const firstIds = first.done?.recommendations.map(card => card.dish_id) ?? [];
    expect(firstIds).toHaveLength(6);
    const second = await turn("More options");
    expect(second.done?.recommendations).toHaveLength(2);
    expect(second.done?.recommendations.every(card => !firstIds.includes(card.dish_id))).toBe(true);
    expect((await turn("More options")).result.message).toContain("already shown");
    expect(mocks.provider).not.toHaveBeenCalled();
    const other = await turn("Show other eligible dishes");
    expect(other.result.state.constraints).not.toHaveProperty("query");
    expect(other.result.state.constraints).toMatchObject({ maxBudgetRupees: 300, spicePreference: 1, maxEtaMinutes: 30 });
  });

  it("asks before suggesting unverified ingredients and does not use invalid quantities", async () => {
    expect((await turn("Find dinner without onions")).result.message).toContain("not complete ingredients");
    expect(mocks.provider).not.toHaveBeenCalled();
    expect((await turn("Find 0 plates of dosa")).result.message).toContain("between 1 and 20");
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it("enforces a combined allergy list across later searches without changing the saved profile", async () => {
    const good = candidate("eligible");
    mocks.catalogue.mockResolvedValue({ candidates: [good, candidate("peanut", { allergens: ["peanut"] }),
      candidate("dairy", { allergens: ["dairy"] }), candidate("soy", { allergens: ["soy"] })] });
    const { done } = await turn("Find dosa. I am allergic to peanuts, dairy and soy.");
    expect(mocks.request.requestExcludeAllergens).toEqual(["peanut", "dairy", "soy"]);
    expect(done?.recommendations.map(card => card.dish_id)).toEqual(["eligible"]);
    const next = await turn("More options");
    expect(next.done?.recommendations).toEqual([]);
    expect(next.result.state.constraints.excludeAllergens).toEqual(["peanut", "dairy", "soy"]);
  });

  function awaitingPreview(stage: "standard" | "high_value" = "standard") {
    mocks.stored = {
      status: stage === "standard" ? "AWAITING_CONFIRMATION" : "AWAITING_HIGH_VALUE_CONFIRMATION",
      state: { ...emptyConversationState(), constraints: { maxBudgetRupees: 500, dietHint: "veg", excludeAllergens: [] },
        pendingPreview: { confirmationId: "test-confirmation", cartVersion: 4, total: 200,
          expiresAt: "2099-01-01T00:00:00Z", stage, requiresAdditionalConfirmation: stage === "high_value", preview: {} } },
    };
  }

  it("invalidates a rejected placement, requiring a new preview instead of retrying the old confirmation", async () => {
    awaitingPreview();
    mocks.toolHandler = (name) => name === "view_cart"
      ? { isError: false, structured: { ok: true, data: { version: 4 } } }
      : { isError: true, structured: { ok: false, error: "CONFIRMATION_STALE", message: "This confirmation is stale." } };
    const first = await turn("Yes, place the order.");
    expect(first.result.status).toBe("CART_READY");
    expect(first.result.state.pendingPreview).toBeUndefined();
    expect(first.result.state.requiresFreshPreview).toBe(true);
    expect(first.result.message).toContain("fresh preview");
    await turn("Yes, place the order.");
    expect(mocks.search.mock.calls.filter(([name]) => name === "place_order")).toHaveLength(1);
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it("cancels the conversation preview explicitly and blocks later bare approval", async () => {
    awaitingPreview();
    const cancelled = await turn("Cancel the order preview.");
    expect(cancelled.result.status).toBe("CART_READY");
    expect(cancelled.result.state.pendingPreview).toBeUndefined();
    expect(cancelled.result.state.requiresFreshPreview).toBe(true);
    const again = await turn("Yes, place the order.");
    expect(again.result.message).toContain("fresh preview");
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("never retries an interrupted placement, reports uncertainty and requires a fresh preview", async () => {
    awaitingPreview();
    mocks.toolHandler = (name) => {
      if (name === "view_cart") return { isError: false, structured: { ok: true, data: { version: 4 } } };
      throw new Error("connection lost during placement");
    };
    const first = await turn("Yes, place the order.");
    expect(first.result.message).toContain("could not verify whether the order was placed");
    expect(first.events.some(event => event.type === "error" && event.error === "ORDER_CONFIRMATION_UNCERTAIN")).toBe(true);
    expect(first.result.state.pendingPreview).toBeUndefined();
    expect(first.result.state.requiresFreshPreview).toBe(true);
    await turn("Yes, place the order.");
    expect(mocks.search.mock.calls.filter(([name]) => name === "place_order")).toHaveLength(1);
  });

  it("does not claim a malformed success payload is an actual order", async () => {
    awaitingPreview();
    mocks.toolHandler = (name) => name === "view_cart"
      ? { isError: false, structured: { ok: true, data: { version: 4 } } }
      : { isError: false, structured: { ok: true, data: {} } };
    const result = await turn("Yes, place the order.");
    expect(result.result.status).toBe("CART_READY");
    expect(result.result.message).toContain("could not verify whether the order was placed");
    expect(result.events.some(event => event.type === "tool" && event.name === "place_order" && event.status === "failed")).toBe(true);
    expect(result.result.state.pendingPreview).toBeUndefined();
  });

  it("completes a valid two-stage approval, then answers repeated approval without another placement", async () => {
    awaitingPreview();
    let calls = 0;
    mocks.toolHandler = (name) => {
      if (name === "view_cart") return { isError: false, structured: { ok: true, data: { version: 4 } } };
      calls += 1;
      if (calls === 1) return { isError: true, structured: { ok: false, error: "HIGH_VALUE_RECONFIRMATION_REQUIRED",
        details: { confirmation_id: "second", expires_at: "2099-01-01T00:00:00Z", total: 2058 } } };
      return { isError: false, structured: { ok: true, data: { order_id: "ord_demo", status: "PLACED", total: 2058 } } };
    };
    const first = await turn("Yes, place the order.");
    expect(first.result.status).toBe("AWAITING_HIGH_VALUE_CONFIRMATION");
    expect(first.result.state.pendingPreview?.confirmationId).toBe("second");
    const second = await turn("Confirm order.");
    expect(second.result.status).toBe("ORDER_PLACED");
    expect(second.result.state.lastOrderId).toBe("ord_demo");
    const repeated = await turn("Yes, place the order.");
    expect(repeated.result.message).toContain("already been placed");
    expect(calls).toBe(2);
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it("rechecks cart version even at the second high-value confirmation", async () => {
    awaitingPreview("high_value");
    mocks.toolHandler = () => ({ isError: false, structured: { ok: true, data: { version: 5 } } });
    const first = await turn("Confirm order.");
    expect(first.result.status).toBe("CART_READY");
    expect(first.result.state.requiresFreshPreview).toBe(true);
    expect(mocks.search.mock.calls.map(([name]) => name)).toEqual(["view_cart"]);
  });

  it("does not silently replace a restaurant-specific request with city-wide direct search", async () => {
    mocks.toolResponse = { isError: false, structured: { ok: true, data: { restaurants: [] } } };
    await turn("Find dosa from Spice House 7");
    await turn("More options");
    expect(mocks.catalogue).not.toHaveBeenCalled();
  });

});
