import type { Database } from "@twiggy/database";
import { getProfile } from "../auth/profile.js";
import { env } from "../config.js";
import { AppError } from "../errors.js";
import { classifyApproval } from "./approval.js";
import {
  formatFreshPreviewRequired,
  formatRejectedCartModification,
  formatSuccessfulCartModification,
  type CartView,
} from "./cart-modification.js";
import {
  appendMessage,
  getOrCreateConversation,
  listConversationMessages,
  readState,
  saveConversationState,
} from "./conversations.js";
import { createConfiguredLlmProvider, type LlmMessage, type LlmProvider, type LlmTool } from "./llm.js";
import { callGenieTool, listGenieTools, withGenieMcpClient } from "./mcp-client.js";
import { GENIE_SYSTEM_PROMPT } from "./prompt.js";
import { invalidateApprovals, type ConversationState, type ConversationStatus } from "./state.js";
import { sanitizeToolPayload, wrapUntrustedToolResult } from "./untrusted.js";
import { isAlternativeRequest, isMoreOptionsRequest, isNewFoodRequest, isReadOnlyFoodRequest, mergeConstraints } from "./constraints.js";
import { clarifyingQuestion, hasNutritionTarget, isBroadComfortRequest, isBroadHealthRequest, mentionsNutrition, requestNeedsClarification } from "./clarification.js";
import { isUsualRequest, parseQuantity, parseBudgetRupees, parseRequestBudgetRaise, parseRequestDietChange, isRequestBudgetReset, parseLiftedAllergens } from "./language.js";
import {
  formatPreferenceMemoryMessage,
  getPreferenceMemory,
} from "../commerce/preference-memory.js";
import { viewCart } from "../commerce/cart.js";
import { syncCartRequestConstraints } from "../commerce/cart-constraints.js";
import { getDishOfferForUser, getSmartBasketCatalogue } from "../commerce/menu.js";
import {
  ambiguousDuplicateDish,
  applyCartConstraintArgs,
  applyConstraintArgs,
  dishConstraintFailure,
  formatGroundedPreview,
  formatGroundedRecommendations,
  isAvailableOrderingChoice,
  mergeRecommendations,
  rankGenieRecommendations,
  recommendationMeetsConstraints,
  type VerifiedRecommendation,
} from "./grounding.js";
import type { LlmUsage } from "./llm.js";
import { pacedChatTimeoutMs } from "./rate-limit.js";

export type GenieEvent =
  | { type: "conversation"; conversation_id: string }
  | { type: "status"; status: ConversationStatus }
  | { type: "token"; text: string }
  | {
      type: "tool";
      name: string;
      status: "started" | "succeeded" | "failed";
      duration_ms?: number;
      summary: string;
      input_summary?: string;
      result_summary?: string;
      error?: string;
    }
  | { type: "preview"; preview: Record<string, unknown> }
  | { type: "recommendations"; source: "genie_tools"; recommendations: VerifiedRecommendation[] }
  | { type: "error"; error: string; message: string; details?: Record<string, unknown> }
  | {
      type: "done";
      conversation_id: string;
      status: ConversationStatus;
      message: string;
      usage?: LlmUsage;
      recommendations: VerifiedRecommendation[];
    };

type Emit = (event: GenieEvent) => void;

const BLOCKED_MODEL_TOOLS = new Set(["place_order"]);

function summarizeTool(name: string, structured: { ok?: boolean; error?: string; data?: unknown }): string {
  if (structured.ok === false) {
    return `${name} failed: ${structured.error ?? "error"}`;
  }
  const data = structured.data as Record<string, unknown> | undefined;
  if (name === "view_cart" && data) {
    return `Cart total ₹${String(data.total ?? "?")}`;
  }
  if (name === "preview_order" && data) {
    return `Preview total ₹${String(data.total ?? "?")}`;
  }
  if (name === "search_restaurants" && data) {
    const restaurants = data.restaurants as unknown[] | undefined;
    return `Found ${restaurants?.length ?? 0} restaurants`;
  }
  return `${name} completed`;
}

function summarizeUnknown(value: unknown): string {
  try {
    return JSON.stringify(sanitizeToolPayload(value)).slice(0, 240);
  } catch {
    return "Summary unavailable";
  }
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new AppError(400, "INVALID_TOOL_INPUT", "The model produced malformed tool input.");
  }
  throw new AppError(400, "INVALID_TOOL_INPUT", "The model produced malformed tool input.");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function dishRecommendation(
  dish: Record<string, unknown>,
  restaurant: { id: string; name: string; rating: number; is_open: boolean; cuisine?: string },
  source: string,
): VerifiedRecommendation | null {
  const dishId = String(dish.id ?? dish.dish_id ?? "");
  const name = String(dish.name ?? "");
  // Never turn absent/malformed tool facts into ₹0, zero-minute, or
  // "no allergens" recommendations. Recover from the trusted catalogue instead.
  if (!dishId || !name || !restaurant.id || !restaurant.name || !restaurant.is_open ||
      typeof dish.price !== "number" || !Number.isFinite(dish.price) || dish.price < 0 ||
      typeof dish.delivery_eta_minutes !== "number" || !Number.isFinite(dish.delivery_eta_minutes) || dish.delivery_eta_minutes <= 0 ||
      typeof dish.spice_level !== "number" || !Number.isInteger(dish.spice_level) || dish.spice_level < 0 || dish.spice_level > 5 ||
      !["veg", "egg", "nonveg"].includes(String(dish.veg_type)) ||
      typeof dish.jain_friendly !== "boolean" || !Array.isArray(dish.allergens) || !dish.allergens.every((item) => typeof item === "string")) return null;
  return {
    dish_id: dishId,
    name,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    cuisine: restaurant.cuisine,
    price: dish.price,
    rating: Number(dish.rating ?? restaurant.rating ?? 0),
    spice_level: dish.spice_level,
    veg_type: String(dish.veg_type ?? ""),
    jain_friendly: Boolean(dish.jain_friendly),
    allergens: Array.isArray(dish.allergens) ? dish.allergens.map(String) : [],
    delivery_eta_minutes: dish.delivery_eta_minutes,
    is_open: true,
    explanation: `Returned by this Genie turn via ${source}. Price, diet, allergens, and simulated ETA come from catalogue tools.`,
  };
}

function recommendationsFromTool(name: string, data: unknown): VerifiedRecommendation[] {
  const payload = asRecord(data);
  if (!payload) return [];
  const cards: VerifiedRecommendation[] = [];

  if (name === "get_menu") {
    const restaurant = asRecord(payload.restaurant);
    const dishes = Array.isArray(payload.dishes) ? payload.dishes : [];
    if (!restaurant) return [];
    for (const row of dishes) {
      const dish = asRecord(row);
      if (!dish) continue;
      const card = dishRecommendation(
        dish,
        {
          id: String(restaurant.id ?? ""),
          name: String(restaurant.name ?? ""),
          rating: Number(restaurant.rating ?? 0),
          is_open: restaurant.is_open === true,
          cuisine: String(restaurant.cuisine ?? ""),
        },
        "get_menu",
      );
      if (card) cards.push(card);

    }
  }

  if (name === "search_restaurants") {
    const restaurants = Array.isArray(payload.restaurants) ? payload.restaurants : [];
    for (const row of restaurants) {
      const restaurant = asRecord(row);
      if (!restaurant) continue;
      const dishes = Array.isArray(restaurant.dishes) ? restaurant.dishes : [];
      for (const dishRow of dishes) {
        const dish = asRecord(dishRow);
        if (!dish) continue;
        const card = dishRecommendation(
          dish,
          {
            id: String(restaurant.id ?? ""),
            name: String(restaurant.name ?? ""),
            rating: Number(restaurant.rating ?? 0),
            is_open: restaurant.is_open === true,
          cuisine: String(restaurant.cuisine ?? ""),
          },
          "search_restaurants",
        );
        if (card) cards.push(card);

      }
    }
  }

  return cards;
}

function toLlmTools(tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>): LlmTool[] {
  return tools
    .filter((tool) => !BLOCKED_MODEL_TOOLS.has(tool.name))
    .map((tool) => ({
      name: tool.name,
      description: tool.description ?? tool.name,
      parameters: tool.inputSchema ?? { type: "object", properties: {} },
    }));
}

async function executeAllowedTool(
  client: Parameters<typeof callGenieTool>[0],
  name: string,
  args: Record<string, unknown>,
  state: ConversationState,
  emit: Emit,
  context: {
    db: Database;
    userId: string;
    recommendations: VerifiedRecommendation[];
    sawCatalogueSearch: boolean;
    readOnlySearch?: boolean;
  },
) {
  if (name === "place_order") {
    emit({
      type: "tool",
      name,
      status: "failed",
      summary: "place_order is blocked until the user approves the current preview.",
    });
    return {
      state,
      result: {
        ok: false,
        error: "CONFIRMATION_REQUIRED",
        message: "Genie cannot place an order until the authenticated user approves the current preview.",
      },
    };
  }

  if (context.readOnlySearch && !["search_restaurants", "get_menu", "view_cart"].includes(name)) {
    emit({ type: "tool", name, status: "failed", summary: "This request is for recommendations, not a cart change.", error: "RECOMMENDATION_ONLY" });
    return { state, result: wrapUntrustedToolResult(name, { ok: false, error: "RECOMMENDATION_ONLY", message: "Find eligible dishes without modifying the cart." }) };
  }
  const constrainedArgs = applyCartConstraintArgs(name, applyConstraintArgs(name, args, state.constraints), state.constraints);

  if (name === "add_to_cart") {
    const dishId = String(constrainedArgs.dish_id ?? "");
    const quantity = Number(constrainedArgs.quantity ?? 1);
    const offer = dishId ? await getDishOfferForUser(context.db, context.userId, dishId) : null;
    const queryMismatch =
      offer && state.constraints.query && !offer.name.toLowerCase().includes(state.constraints.query.toLowerCase())
        ? `${offer.name} does not match the requested ${state.constraints.query}. The item was not added.`
        : null;
    const duplicateFailure = offer ? ambiguousDuplicateDish(offer, context.recommendations) : null;
    const failure = offer
      ? queryMismatch ?? duplicateFailure ?? dishConstraintFailure(offer, quantity, state.constraints)
      : null;
    if (failure) {
      emit({
        type: "tool",
        name,
        status: "failed",
        summary: failure,
        input_summary: summarizeUnknown(constrainedArgs),
        error: "CONSTRAINT_UNMET",
      });
      return {
        state,
        result: wrapUntrustedToolResult(name, {
          ok: false,
          error: "CONSTRAINT_UNMET",
          message: failure,
        }),
      };
    }
  }

  emit({
    type: "tool",
    name,
    status: "started",
    summary: `${name} started`,
    input_summary: summarizeUnknown(constrainedArgs),
  });
  let called;
  try { called = await callGenieTool(client, name, constrainedArgs); }
  catch (error) {
    emit({ type: "tool", name, status: "failed", summary: "Tool connection failed", error: "MCP_CLIENT_ERROR" });
    if (error instanceof AppError) throw error;
    throw new AppError(502, "MCP_CLIENT_ERROR", "Genie could not complete the authenticated tool call.");
  }
  emit({
    type: "tool",
    name,
    status: called.isError ? "failed" : "succeeded",
    duration_ms: called.durationMs,
    summary: summarizeTool(name, called.structured),
    input_summary: summarizeUnknown(constrainedArgs),
    result_summary: summarizeUnknown(sanitizeToolPayload(called.structured)),
    error: called.structured.error,
  });

  let next = state;
  if (["add_to_cart", "update_cart", "remove_from_cart", "replace_cart_item"].includes(name)) {
    next = invalidateApprovals(state);
    const cart = called.structured.data as { version?: number; items?: Array<{ id: string }> } | undefined;
    next.cartVersion = cart?.version;
    next.lastCartItemId = cart?.items?.[0]?.id;
  }

  if ((name === "get_menu" || name === "search_restaurants") && !called.isError) {
    context.sawCatalogueSearch = true;
    const incoming = recommendationsFromTool(name, called.structured.data).filter(
      (card) => isAvailableOrderingChoice(card) && recommendationMeetsConstraints(card, state.constraints),
    );
    context.recommendations = mergeRecommendations(context.recommendations, incoming).filter(
      (card) => isAvailableOrderingChoice(card) && recommendationMeetsConstraints(card, state.constraints),
    );
    if (state.constraints.minSpiceLevel !== undefined) {
      context.recommendations = [...context.recommendations].sort(
        (left, right) => right.spice_level - left.spice_level || left.dish_id.localeCompare(right.dish_id),
      );
    }
    // Publish only final, filtered recommendations after the turn completes.
  }

  if (name === "preview_order" && !called.isError) {
    const preview = called.structured.data as Record<string, unknown>;
    const confirmationId = String(preview.confirmation_id ?? "");
    next = {
      ...invalidateApprovals(state),
      cartVersion: Number(preview.cart_version ?? state.cartVersion),
      requiresFreshPreview: false,
      pendingPreview: {
        confirmationId,
        cartVersion: Number(preview.cart_version ?? 0),
        total: Number(preview.total ?? 0),
        expiresAt: String(preview.expires_at ?? ""),
        stage: "standard",
        requiresAdditionalConfirmation: Boolean(preview.requires_additional_confirmation),
        preview,
      },
    };
    const publicPreview = { ...preview };
    delete publicPreview.confirmation_id;
    emit({ type: "preview", preview: publicPreview });
  }

  if (name === "track_order" && !called.isError) {
    const order = called.structured.data as { order_id?: string } | undefined;
    next = { ...next, lastOrderId: order?.order_id ?? next.lastOrderId };
  }

  return { state: next, result: wrapUntrustedToolResult(name, called.structured) };
}

async function placeApprovedOrder(
  client: Parameters<typeof callGenieTool>[0],
  state: ConversationState,
  emit: Emit,
) {
  const pending = state.pendingPreview;
  if (!pending?.confirmationId) {
    throw new AppError(409, "CONFIRMATION_REQUIRED", "There is no current preview to approve.");
  }

  emit({ type: "tool", name: "place_order", status: "started", summary: "place_order started" });
  const placed = await callGenieTool(client, "place_order", { confirmation_id: pending.confirmationId });
  const order = placed.structured.data as { order_id?: string; status?: string; total?: number } | undefined;
  const verifiedResult = Boolean(order?.order_id && typeof order.order_id === "string" && typeof order.status === "string"
    && typeof order.total === "number" && Number.isFinite(order.total));
  emit({
    type: "tool",
    name: "place_order",
    status: placed.isError || !verifiedResult ? "failed" : "succeeded",
    duration_ms: placed.durationMs,
    summary: !placed.isError && !verifiedResult ? "Order result could not be verified" : summarizeTool("place_order", placed.structured),
  });

  if (placed.structured.error === "HIGH_VALUE_RECONFIRMATION_REQUIRED") {
    const details = placed.structured.details ?? {};
    if (typeof details.confirmation_id !== "string" || !details.confirmation_id ||
        typeof details.expires_at !== "string" || !Number.isFinite(Date.parse(details.expires_at))) {
      throw new AppError(502, "INVALID_CONFIRMATION_RESPONSE", "The second confirmation could not be verified.");
    }
    const nextPreview: Record<string, unknown> = {
      ...pending.preview,
      expires_at: details.expires_at ?? pending.expiresAt,
      total: details.total ?? pending.total,
      requires_additional_confirmation: true,
      high_value_warning: `This order is ₹${String(details.total ?? pending.total)}, which is above ₹2,000. Please confirm again to place it.`,
    };
    delete nextPreview.confirmation_id;
    emit({ type: "preview", preview: nextPreview });
    return {
      status: "AWAITING_HIGH_VALUE_CONFIRMATION" as const,
      state: {
        ...state,
        previewApproved: true,
        highValueApproved: false,
        pendingPreview: {
          ...pending,
          confirmationId: String(details.confirmation_id ?? ""),
          total: Number(details.total ?? pending.total),
          expiresAt: String(details.expires_at ?? pending.expiresAt),
          stage: "high_value" as const,
          requiresAdditionalConfirmation: true,
          preview: nextPreview,
        },
      },
      message: `This order is ₹${String(details.total ?? pending.total)}, which is above ₹2,000. Please confirm again if you want me to place it.`,
    };
  }

  if (placed.isError) {
    return {
      status: "CART_READY" as const,
      state: { ...invalidateApprovals(state), requiresFreshPreview: true },
      message: `${placed.structured.message ?? "The order could not be placed."} Review your cart and request a fresh preview before confirming again.`,
    };
  }

  if (!verifiedResult || !order) {
    throw new AppError(502, "INVALID_ORDER_RESPONSE", "The order result could not be verified.");
  }
  return {
    status: "ORDER_PLACED" as const,
    state: {
      ...invalidateApprovals(state),
      lastOrderId: order.order_id,
    },
    message: `Your simulated order ${order.order_id} is ${order.status}. Total ₹${String(order.total)}. No real food is being delivered.`,
  };
}

export async function runGenieTurn(input: {
  db: Database;
  userId: string;
  bearerToken: string;
  conversationId?: string;
  message: string;
  approve?: boolean;
  provider?: LlmProvider;
  emit: Emit;
}) {
  const conversation = await getOrCreateConversation(input.db, input.userId, input.conversationId);
  input.emit({ type: "conversation", conversation_id: conversation.id });
  let state = readState(conversation.state);
  let status = (conversation.status as ConversationStatus) || "UNDERSTANDING";
  const wasAwaitingApproval =
    status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION";
  const readOnlyFoodRequest = !input.approve && isReadOnlyFoodRequest(input.message);
  const moreOptions = readOnlyFoodRequest && isMoreOptionsRequest(input.message);
  const otherDishes = readOnlyFoodRequest && isAlternativeRequest(input.message);
  const explicitRestaurant = /\b(?:restaurant|menu|from|at)\s+(?!my active filters|this budget|least|most)/i.test(input.message);
  const newFoodRequest = isNewFoodRequest(input.message);
  if (newFoodRequest || otherDishes) state = { ...state, shownRecommendationIds: [] };
  if (readOnlyFoodRequest && (newFoodRequest || explicitRestaurant)) {
    state = { ...state, restaurantScopedSearch: explicitRestaurant };
  }
  if (readOnlyFoodRequest && wasAwaitingApproval) {
    state = { ...invalidateApprovals(state), requiresFreshPreview: true };
    status = "CART_READY";
  }
  const previousConstraints = JSON.stringify(state.constraints);
  state = { ...state, constraints: mergeConstraints(state.constraints, input.message) };
  if (JSON.stringify(state.constraints) !== previousConstraints) {
    state = invalidateApprovals(state);
    if (status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION") {
      status = "CART_READY";
    }
  }
  const synced = await syncCartRequestConstraints(
    input.db,
    input.userId,
    conversation.id,
    mergeConstraints({}, input.message),
    input.message,
  );
  // The cart is authoritative for hard restrictions. Old conversation snapshots
  // must not reapply a restriction that was explicitly changed or cleared.
  const profile = await getProfile(input.db, input.userId);
  const requestBudget = synced.requestBudgetPaise === null ? undefined : synced.requestBudgetPaise / 100;
  const effectiveBudget = profile.budget === null ? requestBudget : Math.min(profile.budget, requestBudget ?? profile.budget);
  state = {
    ...state,
    constraints: {
      ...state.constraints,
      maxBudgetRupees: effectiveBudget,
      excludeAllergens: [...new Set([...profile.allergens, ...synced.requestExcludeAllergens])],
      dietHint: synced.requestDiet === "jain" || profile.diet === "jain" ? "jain"
        : synced.requestDiet === "veg" || profile.diet === "veg" ? "veg"
        : synced.requestDiet === "eggetarian" || profile.diet === "eggetarian" ? "eggetarian" : undefined,
    },
  };
  if (JSON.stringify(state.constraints) !== previousConstraints) {
    state = invalidateApprovals(state);
    if (wasAwaitingApproval) status = "CART_READY";
  }
  await appendMessage(input.db, conversation.id, "user", input.message);

  const approval = classifyApproval(input.message, Boolean(input.approve));

  const finish = async (
    nextStatus: ConversationStatus,
    nextState: ConversationState,
    message: string,
    usage?: LlmUsage,
    recommendations: VerifiedRecommendation[] = [],
  ) => {
    if (recommendations.length) {
      nextState = { ...nextState, shownRecommendationIds: [...new Set([
        ...(moreOptions ? nextState.shownRecommendationIds ?? [] : []),
        ...recommendations.map((card) => card.dish_id),
      ])].slice(-120) };
    }
    await saveConversationState(input.db, conversation.id, nextStatus, nextState);
    await appendMessage(input.db, conversation.id, "assistant", message, { recommendations });
    if (recommendations.length) input.emit({ type: "recommendations", source: "genie_tools", recommendations });
    input.emit({
      type: "done",
      conversation_id: conversation.id,
      status: nextStatus,
      message,
      recommendations,
      ...(usage ? { usage } : {}),
    });
    return { conversationId: conversation.id, status: nextStatus, message, state: nextState };
  };

  const parsedQuantity = parseQuantity(input.message);
  if (parsedQuantity !== undefined && (!Number.isInteger(parsedQuantity) || parsedQuantity < 1 || parsedQuantity > 20)) {
    const constraints = { ...state.constraints };
    delete constraints.quantity;
    return finish("NEEDS_CLARIFICATION", { ...invalidateApprovals(state), constraints, requiresFreshPreview: true },
      "Please choose a quantity between 1 and 20 for a dish. I haven't changed any cart items.");
  }

  if (parseRequestDietChange(input.message) !== undefined || isRequestBudgetReset(input.message) || parseLiftedAllergens(input.message).length > 0) {
    const cart = await viewCart(input.db, input.userId);
    state = { ...invalidateApprovals(state), requiresFreshPreview: true };
    const diet = cart.request_diet ? `Active request diet: ${cart.request_diet}.` : "Using your saved diet.";
    const budget = cart.request_budget == null ? "Using your saved budget." : `Active request budget: ₹${cart.request_budget}.`;
    const requestAllergens = (cart.request_exclude_allergens ?? []).map((item) => item.replaceAll("_", " "));
    const savedAllergens = profile.allergens.map((item) => item.replaceAll("_", " "));
    const allergenSummary = `Request exclusions: ${requestAllergens.join(", ") || "none"}. Saved exclusions: ${savedAllergens.join(", ") || "none"}.`;
    const lifted = parseLiftedAllergens(input.message).length > 0;
    return finish("CART_READY", state, lifted
      ? `Request allergen exclusions updated. ${allergenSummary} Your saved diet, budget and profile exclusions still apply. Your cart items are unchanged; review a fresh preview before ordering.`
      : `Request filters updated. ${diet} Effective diet: ${cart.effective_diet ?? profile.diet}. ${budget} Effective checkout limit: ${cart.effective_budget == null ? "no cap" : `₹${cart.effective_budget}`}. ${allergenSummary} Your saved profile has not changed. Your cart items are unchanged; review a fresh preview before ordering.`);
  }

  if (parseRequestBudgetRaise(input.message) !== undefined) {
    const cart = await viewCart(input.db, input.userId);
    state = { ...invalidateApprovals(state), requiresFreshPreview: true };
    const request = cart.request_budget;
    const effective = cart.effective_budget;
    const cap = cart.budget !== null && request !== null && request > cart.budget
      ? " Your saved profile budget still caps checkout. To raise that limit, use the Profile budget approval flow."
      : "";
    const cartNote = cart.items.length
      ? ` Your cart is ₹${cart.total}. ${cart.budget_ok ? "It is within the budget; preview it again before confirming." : "It is over the effective limit; edit the cart before previewing."}`
      : " Your cart is empty. What would you like to eat?";
    return finish("CART_READY", state,
      `Request budget updated to ₹${request}. Your effective checkout limit is ₹${effective}.${cap}${cartNote}`);
  }

  if (/^(?:please\s+)?(?:raise|increase|change|set)\s+(?:the\s+|my\s+)?(?:request\s+)?budget[.!?]?$/i.test(input.message.trim())) {
    return finish(status, state, "What new request budget would you like? For example, say ‘Increase my budget to ₹500.’ Your saved profile budget still applies.");
  }

  if (status === "ORDER_PLACED" && approval.kind === "approve" && state.lastOrderId) {
    return finish("ORDER_PLACED", state,
      `Your previous simulated order ${state.lastOrderId} has already been placed. I have not placed another order. Request a new preview for a new order.`);
  }

  if (wasAwaitingApproval && !readOnlyFoodRequest && approval.kind === "modify") {
    state = { ...invalidateApprovals(state), requiresFreshPreview: true };
    status = "CART_READY";
    input.emit({ type: "status", status });
    const requestedQuantity = parseQuantity(input.message);
    if (requestedQuantity !== undefined) {
      return withGenieMcpClient(input.bearerToken, async (client) => {
        const viewed = await callGenieTool(client, "view_cart", {});
        const cart = (viewed.structured.data ?? null) as CartView | null;
        const items = Array.isArray(cart?.items) ? cart.items : [];
        if (items.length !== 1) {
          return finish(
            "CART_READY",
            state,
            formatRejectedCartModification({
              cart,
              requestedQuantity,
              message:
                items.length === 0
                  ? "There is no cart item to change."
                  : "The cart has more than one item, so I did not guess which quantity to change.",
            }),
          );
        }
        const item = items[0] as { id?: unknown; quantity?: unknown };
        const itemId = String(item.id ?? "");
        input.emit({
          type: "tool",
          name: "update_cart",
          status: "started",
          summary: "update_cart started",
          input_summary: summarizeUnknown({ cart_item_id: itemId, quantity: requestedQuantity }),
        });
        const updated = await callGenieTool(client, "update_cart", {
          cart_item_id: itemId,
          quantity: requestedQuantity,
        });
        input.emit({
          type: "tool",
          name: "update_cart",
          status: updated.isError ? "failed" : "succeeded",
          duration_ms: updated.durationMs,
          summary: summarizeTool("update_cart", updated.structured),
          input_summary: summarizeUnknown({ cart_item_id: itemId, quantity: requestedQuantity }),
          result_summary: summarizeUnknown(sanitizeToolPayload(updated.structured)),
          error: updated.structured.error,
        });
        if (updated.isError) {
          const current = await callGenieTool(client, "view_cart", {});
          return finish(
            "CART_READY",
            { ...state, cartVersion: (current.structured.data as { version?: number } | undefined)?.version },
            formatRejectedCartModification({
              cart: (current.structured.data ?? cart) as CartView,
              requestedQuantity,
              error: updated.structured.error,
              message: updated.structured.message,
              details: updated.structured.details,
            }),
          );
        }
        const updatedCart = updated.structured.data as { version?: number } | undefined;
        state = {
          ...invalidateApprovals(state),
          cartVersion: updatedCart?.version,
          requiresFreshPreview: true,
        };
        input.emit({
          type: "tool",
          name: "preview_order",
          status: "started",
          summary: "preview_order started",
        });
        const previewed = await callGenieTool(client, "preview_order", {});
        input.emit({
          type: "tool",
          name: "preview_order",
          status: previewed.isError ? "failed" : "succeeded",
          duration_ms: previewed.durationMs,
          summary: summarizeTool("preview_order", previewed.structured),
          error: previewed.structured.error,
        });
        if (previewed.isError) {
          return finish(
            "CART_READY",
            state,
            `The cart was updated, but a fresh preview could not be created. ${previewed.structured.message ?? "Please ask for a new preview before approving."}`,
          );
        }
        const preview = previewed.structured.data as Record<string, unknown>;
        const publicPreview = { ...preview };
        delete publicPreview.confirmation_id;
        input.emit({ type: "preview", preview: publicPreview });
        state = {
          ...state,
          cartVersion: Number(preview.cart_version ?? state.cartVersion),
          requiresFreshPreview: false,
          pendingPreview: {
            confirmationId: String(preview.confirmation_id ?? ""),
            cartVersion: Number(preview.cart_version ?? 0),
            total: Number(preview.total ?? 0),
            expiresAt: String(preview.expires_at ?? ""),
            stage: "standard",
            requiresAdditionalConfirmation: Boolean(preview.requires_additional_confirmation),
            preview,
          },
        };
        return finish(
          "AWAITING_CONFIRMATION",
          state,
          formatSuccessfulCartModification(formatGroundedPreview(preview)),
        );
      });
    }
  } else if (wasAwaitingApproval && !readOnlyFoodRequest && approval.kind === "reject") {
    state = { ...invalidateApprovals(state), requiresFreshPreview: true };
    return finish("CART_READY", state, "Okay, I will not place that order. Request a fresh preview if you decide to order later.");
  } else if (approval.kind === "approve" && state.requiresFreshPreview && !state.pendingPreview) {
    return finish("CART_READY", state, formatFreshPreviewRequired());
  } else if ((status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION") && approval.kind === "approve") {
    let placed: Awaited<ReturnType<typeof placeApprovedOrder>> | undefined;
    try {
      placed = await withGenieMcpClient(input.bearerToken, async (client) => {
        const cart = await callGenieTool(client, "view_cart", {});
        const cartData = cart.structured.data as { version?: number } | undefined;
        if (cart.isError || !state.pendingPreview || cartData?.version !== state.pendingPreview.cartVersion) {
          return {
            status: "CART_READY" as const,
            state: { ...invalidateApprovals(state), requiresFreshPreview: true },
            message: "I could not verify the current cart matches the preview. Review your cart and request a fresh preview before ordering.",
          };
        }
        return placeApprovedOrder(client, {
          ...state, previewApproved: true, highValueApproved: status === "AWAITING_HIGH_VALUE_CONFIRMATION",
        }, input.emit);
      });
    } catch {
      // An interrupted placement is not evidence that no order was created.
      // Never replay the action or leave an old confirmation ready to reuse.
      input.emit({ type: "error", error: "ORDER_CONFIRMATION_UNCERTAIN", message: "The confirmation connection was interrupted. Check Orders and your cart before trying again." });
      return finish("CART_READY", { ...invalidateApprovals(state), requiresFreshPreview: true },
        "I could not verify whether the order was placed. Check Orders and your cart before requesting a fresh preview. I will not retry the order automatically.");
    }
    return finish(placed.status, placed.state, placed.message);
  } else if (
    (status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION") &&
    approval.kind === "unclear" &&
    /^(yes|haan|confirm|ok|okay)\b/i.test(input.message.trim()) === false
  ) {
    // Fall through to the model or a clarification if the reply is not an approval.
  }

  if (
    !input.approve && (hasNutritionTarget(input.message) ||
      ((status === "UNDERSTANDING" || status === "NEEDS_CLARIFICATION") &&
       approval.kind === "unclear" && requestNeedsClarification(input.message, state)))
  ) {
    return finish("NEEDS_CLARIFICATION", state, clarifyingQuestion(input.message));
  }

  if (isUsualRequest(input.message) && approval.kind === "unclear") {
    const memory = await getPreferenceMemory(input.db, input.userId);
    const recommendations = memory.suggestions.map((item) => ({
      dish_id: item.dish_id,
      name: item.name,
      restaurant_id: item.restaurant_id,
      restaurant_name: item.restaurant_name,
      price: item.price,
      rating: item.rating,
      spice_level: item.spice_level,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
      allergens: item.allergens,
      delivery_eta_minutes: item.delivery_eta_minutes,
      is_open: true,
      explanation: item.explanation,
    }));
    const eligible = recommendations.filter((card) => recommendationMeetsConstraints(card, {
      maxBudgetRupees: state.constraints.maxBudgetRupees,
      excludeAllergens: state.constraints.excludeAllergens,
      dietHint: state.constraints.dietHint,
    }));
    const message = recommendations.length && !eligible.length
      ? "Your previous meals no longer match the active budget or dietary restrictions. I can help find a new option."
      : formatPreferenceMemoryMessage({ ...memory, suggestions: memory.suggestions.filter((item) => eligible.some((card) => card.dish_id === item.dish_id)) });
    return finish(eligible.length > 0 ? "RECOMMENDING" : "NEEDS_CLARIFICATION", state, message, undefined, eligible);
  }

  if (readOnlyFoodRequest && /\b(?:no|without|avoid|not|except)\s+(?:onions?|garlic|paneer|tomatoes?|mushrooms?|potatoes?)\b/i.test(input.message)) {
    return finish("NEEDS_CLARIFICATION", { ...invalidateApprovals(state), requiresFreshPreview: true },
      "The catalogue lists dietary tags and allergens, but not complete ingredients, so I cannot verify that ingredient exclusion. Would you like to search using your existing diet and listed allergen filters instead?");
  }

  const requestedBudget = parseBudgetRupees(input.message);
  if (readOnlyFoodRequest && requestedBudget === undefined &&
      /(?:\bbudget\b|₹|\b(?:rupees?|rupaye|rs\.?)\b|रुपये|रुपए)/i.test(input.message) &&
      /(?:\b(?:under|within|below|budget|less than|ke andar)\b|के\s*अंदर)/i.test(input.message)) {
    // The common "within my active filters/budget" follow-up does not supply a new amount.
    if (!/\b(?:my|the|your|active|current|saved)\s+(?:request\s+)?budget\b/i.test(input.message)) {
      return finish("NEEDS_CLARIFICATION", invalidateApprovals(state),
        "What budget amount in rupees should I use? For example, under ₹300. Your current checkout limit stays active.");
    }
  }
  const activeBudget = state.constraints.maxBudgetRupees;
  const notes = [
    mentionsNutrition(input.message)
      ? "These are menu options, not verified healthy choices: the catalogue does not contain nutritional information."
      : "",
    requestedBudget !== undefined && activeBudget !== undefined && requestedBudget > activeBudget
      ? `Your current effective budget is ₹${activeBudget}, not ₹${requestedBudget}. Edit active filters to change the request limit; your saved budget still applies.`
      : "",
  ].filter(Boolean);
  const contextNote = notes.join(" ");

  // Direct recovery is for explicit, read-only food searches. A request for
  // a named restaurant or its menu must never silently become a city-wide search.
  const specificRestaurant = explicitRestaurant || state.restaurantScopedSearch === true;
  const genericMeal = /^(?:what should i (?:eat|order)|what can i eat|i(?:'m| am) hungry|surprise me)[.!?]*$/i.test(input.message.trim());
  const knownSearch = readOnlyFoodRequest && !specificRestaurant &&
    Boolean(genericMeal || moreOptions || otherDishes || state.constraints.query ||
      state.constraints.cuisine || state.constraints.mealKind || state.constraints.minSpiceLevel !== undefined ||
      state.constraints.spicePreference !== undefined);
  const directCatalogue = async (reason: "normal" | "recovery" | "provider") => {
    const started = Date.now();
    input.emit({ type: "status", status: "SEARCHING" });
    input.emit({ type: "tool", name: "catalogue_search", status: "started", summary: "Searching eligible menu dishes" });
    const c = state.constraints;
    try {
      const catalogue = await getSmartBasketCatalogue(input.db, input.userId, {
        cuisine: c.cuisine, budget: c.maxBudgetRupees, max_eta_minutes: c.maxEtaMinutes,
        min_spice_level: c.minSpiceLevel, max_spice_level: c.spicePreference, quantity: c.quantity,
      });
      const seen = new Set(moreOptions ? state.shownRecommendationIds ?? [] : []);
      const eligible = catalogue.candidates.map((dish) => ({
        ...dish, explanation: "Verified catalogue option matching the active ordering filters.",
      }));
      const allMatching = rankGenieRecommendations(eligible, c, eligible.length);
      const recommendations = rankGenieRecommendations(eligible.filter((dish) => !seen.has(dish.dish_id)), c);
      input.emit({ type: "tool", name: "catalogue_search", status: "succeeded",
        duration_ms: Date.now() - started, summary: `Found ${recommendations.length} verified menu options` });
      const note = [reason === "recovery" ? "I checked the eligible catalogue directly to verify the search results." : "", contextNote].filter(Boolean).join(" ");
      const message = moreOptions && seen.size && allMatching.length && !recommendations.length
        ? "I’ve already shown the matching dishes under your current search and filters. I can show other eligible dishes if you want to change the dish or cuisine; your budget, diet, allergens, spice and ETA limits remain active."
        : formatGroundedRecommendations(recommendations, c, reason === "provider", note);
      return { message, recommendations };
    } catch {
      input.emit({ type: "tool", name: "catalogue_search", status: "failed", summary: "Catalogue search unavailable", error: "CATALOGUE_UNAVAILABLE" });
      input.emit({ type: "error", error: "CATALOGUE_UNAVAILABLE", message: "I couldn’t load the catalogue. Please try again or open Discover." });
      return null;
    }
  };
  const directFinish = async (reason: "normal" | "recovery" | "provider") => {
    const result = await directCatalogue(reason);
    return result
      ? finish("RECOMMENDING", invalidateApprovals(state), result.message, undefined, result.recommendations)
      : finish("CART_READY", { ...invalidateApprovals(state), requiresFreshPreview: true },
          "I couldn’t load the catalogue. Please try again or open Discover. Your cart items have not been changed.");
  };
  const broadMealSearch = readOnlyFoodRequest && !specificRestaurant && (moreOptions || otherDishes || genericMeal ||
    isBroadHealthRequest(input.message) || isBroadComfortRequest(input.message) ||
    (!state.constraints.query && !state.constraints.cuisine && state.constraints.mealKind === "main"));
  if (broadMealSearch) return directFinish("normal");

  const history = await listConversationMessages(input.db, conversation.id);
  const memory = await getPreferenceMemory(input.db, input.userId);
  const controller = new AbortController();
  const baseTimeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? env.llmTimeoutMs);
  const timeoutMs = input.provider
    ? baseTimeoutMs
    : pacedChatTimeoutMs(baseTimeoutMs, env.genieMaxToolCalls, env.llmMaxRequestsPerMinute);
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    const provider = input.provider ?? createConfiguredLlmProvider();
    return await withGenieMcpClient(input.bearerToken, async (client) => {
      let listed;
      try {
        listed = await listGenieTools(client);
      } catch (error) {
        if (error instanceof AppError) throw error;
        const cause = error instanceof Error ? error.message : "Unknown MCP client error";
        throw new AppError(502, "MCP_CLIENT_ERROR", "Genie could not list tools from the authenticated MCP server.", {
          cause: cause.slice(0, 180),
        });
      }
      const tools = toLlmTools(listed);
      const searchCalls = new Set<string>();
      timeout = setTimeout(() => controller.abort(), timeoutMs);
      const messages: LlmMessage[] = [
        { role: "system", content: GENIE_SYSTEM_PROMPT },
        {
          role: "system",
          content: JSON.stringify({
            trusted_profile: {
              city: profile.city,
              diet: profile.diet,
              allergens: profile.allergens,
              budget: profile.budget,
            },
            trusted_state: {
              status,
              constraints: state.constraints,
              cart_version: state.cartVersion ?? null,
              awaiting_approval: status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION",
            },
            trusted_preference_memory: memory.enabled
              ? {
                  completed_order_count: memory.completed_order_count,
                  frequent_dishes: memory.frequent_dishes,
                  preferred_cuisines: memory.preferred_cuisines,
                  suggestions: memory.suggestions.map((item) => ({
                    dish_id: item.dish_id,
                    name: item.name,
                    restaurant_id: item.restaurant_id,
                    price: item.price,
                  })),
                  data_used: memory.data_used,
                }
              : { enabled: false, data_used: memory.data_used },
          }),
        },
        ...(isNewFoodRequest(input.message) ? history.slice(-1) : history)
          .filter((row) => row.role === "user" || row.role === "assistant")
          .slice(-12)
          .map((row) => ({ role: row.role as "user" | "assistant", content: row.content })),
      ];

      let assistantText = "";
      const usage: LlmUsage = {};
      let usageComplete = true;
      const toolContext = {
        db: input.db,
        userId: input.userId,
        recommendations: [] as VerifiedRecommendation[],
        sawCatalogueSearch: false,
        readOnlySearch: readOnlyFoodRequest,
        cartMutationFailure: null as null | {
          error?: string;
          message?: string;
          details?: Record<string, unknown>;
        },
      };
      let catalogueFallback = false;
      for (let step = 0; step < env.genieMaxToolCalls; step += 1) {
        let turn;
        try {
          turn = await provider.streamTurn({
          messages,
          tools,
          signal: controller.signal,
          onToken: (text) => input.emit({ type: "token", text }),
          });
        } catch (error) {
          usageComplete = false;
          const providerStatus = error instanceof AppError ? Number(error.details?.provider_status) : NaN;
          const temporary = controller.signal.aborted ||
            (error instanceof AppError && error.code === "LLM_PROVIDER_ERROR" &&
              (error.status === 504 || providerStatus >= 500));
          if (!readOnlyFoodRequest || !knownSearch || !temporary || providerStatus === 429 ||
            (error instanceof AppError && error.status === 429) || toolContext.cartMutationFailure) throw error;
          input.emit({ type: "error", error: "LLM_PROVIDER_ERROR", message: "The model is temporarily unavailable; trying a read-only catalogue search.",
            details: { ...(Number.isFinite(providerStatus) ? { provider_status: providerStatus } : {}), fallback: "catalogue" } });
          catalogueFallback = true;
          break;
        }
        assistantText += turn.text;
        if (![turn.usage?.prompt_tokens, turn.usage?.completion_tokens, turn.usage?.total_tokens].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0)) usageComplete = false;
        if (turn.usage?.prompt_tokens !== undefined) {
          usage.prompt_tokens = (usage.prompt_tokens ?? 0) + turn.usage.prompt_tokens;
        }
        if (turn.usage?.completion_tokens !== undefined) {
          usage.completion_tokens = (usage.completion_tokens ?? 0) + turn.usage.completion_tokens;
        }
        if (turn.usage?.total_tokens !== undefined) {
          usage.total_tokens = (usage.total_tokens ?? 0) + turn.usage.total_tokens;
        }
        if (turn.toolCalls.length === 0) {
          break;
        }
        messages.push({
          role: "assistant",
          content: turn.text,
          tool_calls: turn.toolCalls,
        });
        for (const call of turn.toolCalls) {
          // Avoid repeating identical read-only tool calls; never replay writes.
          const args = parseArgs(call.arguments);
          const signature = JSON.stringify([call.name, Object.entries(args).sort(([a], [b]) => a.localeCompare(b))]);
          if (readOnlyFoodRequest && searchCalls.has(signature)) {
            messages.push({ role: "tool", name: call.name, tool_call_id: call.id,
              content: JSON.stringify({ ok: false, error: "REPEATED_SEARCH", message: "This search already ran. Use the verified results." }) });
            continue;
          }
          if (readOnlyFoodRequest) searchCalls.add(signature);
          const executed = await executeAllowedTool(
            client,
            call.name,
            args,
            state,
            input.emit,
            toolContext,
          );
          state = executed.state;
          const wrapped = executed.result as { result?: { ok?: boolean; error?: string; message?: string; details?: Record<string, unknown> } };
          if (
            ["add_to_cart", "update_cart", "remove_from_cart", "replace_cart_item"].includes(call.name) &&
            wrapped.result?.ok === false && wrapped.result.error !== "RECOMMENDATION_ONLY"
          ) {
            toolContext.cartMutationFailure = {
              error: wrapped.result.error,
              message: wrapped.result.message,
              details: wrapped.result.details,
            };
          }
          if (state.pendingPreview) {
            status = "AWAITING_CONFIRMATION";
          }
          messages.push({
            role: "tool",
            name: call.name,
            tool_call_id: call.id,
            content: JSON.stringify(executed.result),
          });
        }
        // Once a read-only turn has verified matching dishes, no extra model
        // completion is required. The server writes the grounded reply.
        if (readOnlyFoodRequest && toolContext.recommendations.length && !specificRestaurant) break;
      }

      // New, explicit read-only recommendations can be recovered with the exact
      // server filters if the model omitted search or supplied over-narrow filters.
      if (!state.pendingPreview && !toolContext.cartMutationFailure &&
          toolContext.readOnlySearch && knownSearch &&
          toolContext.recommendations.length === 0) {
        await executeAllowedTool(client, "search_restaurants", {
          city: profile.city, limit: 20,
        }, state, input.emit, toolContext);
      }
      if (knownSearch && toolContext.recommendations.length === 0 && !state.pendingPreview && !toolContext.cartMutationFailure) {
        const recovered = await directCatalogue(catalogueFallback ? "provider" : "recovery");
        const reportedUsage = usageComplete && Object.keys(usage).length ? usage : undefined;
        if (recovered) return finish("RECOMMENDING", invalidateApprovals(state), recovered.message, reportedUsage, recovered.recommendations);
        return finish("CART_READY", { ...invalidateApprovals(state), requiresFreshPreview: true },
          "I couldn’t complete the catalogue search. Please try again or open Discover. Your cart items have not been changed.", reportedUsage);
      }
      if (readOnlyFoodRequest && !toolContext.sawCatalogueSearch) {
        throw new AppError(502, "MCP_CLIENT_ERROR", "The catalogue search could not be completed. Please try Discover or check your connection.");
      }
      let finalRecommendations: VerifiedRecommendation[] = [];
      if (toolContext.cartMutationFailure) {
        const current = await callGenieTool(client, "view_cart", {});
        state = {
          ...invalidateApprovals(state),
          cartVersion: (current.structured.data as { version?: number } | undefined)?.version,
          requiresFreshPreview: true,
        };
        status = "CART_READY";
        assistantText = formatRejectedCartModification({
          cart: (current.structured.data ?? null) as CartView | null,
          requestedQuantity: parseQuantity(input.message),
          error: toolContext.cartMutationFailure.error,
          message: toolContext.cartMutationFailure.message,
          details: toolContext.cartMutationFailure.details,
        });
      } else if (state.pendingPreview && status !== "AWAITING_HIGH_VALUE_CONFIRMATION") {
        status = "AWAITING_CONFIRMATION";
        assistantText = formatGroundedPreview(state.pendingPreview.preview);
      } else if (toolContext.sawCatalogueSearch) {
        const seen = new Set(moreOptions ? state.shownRecommendationIds ?? [] : []);
        finalRecommendations = rankGenieRecommendations(toolContext.recommendations.filter((card) => !seen.has(card.dish_id)), state.constraints);
        assistantText = moreOptions && seen.size && !finalRecommendations.length && toolContext.recommendations.length
          ? "I couldn’t find additional verified dishes in this search. Try a new dish or restaurant; your active checkout restrictions stay in place."
          : formatGroundedRecommendations(finalRecommendations, state.constraints, catalogueFallback, contextNote);
        status = "RECOMMENDING";
      } else if (!assistantText.trim()) {
        assistantText = "I used the verified catalogue tools. Tell me how you would like to continue.";
      }

      const reportedUsage =
        usageComplete && Object.keys(usage).length > 0
          ? usage
          : undefined;
      return finish(status === "UNDERSTANDING" ? "RECOMMENDING" : status, state, assistantText, reportedUsage, finalRecommendations);
    });
  } catch (error) {
    const aborted = error instanceof Error && (error.name === "AbortError" || error.message === "This operation was aborted");
    const appError =
      error instanceof AppError
        ? error
        : new AppError(
            aborted ? 504 : 502,
            "LLM_PROVIDER_ERROR",
            aborted ? "The model provider timed out." : "The model provider failed or timed out.",
          );
    input.emit({
      type: "error",
      error: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
    });
    if (knownSearch && appError.status !== 429 && Number(appError.details?.provider_status) !== 429 &&
        ["MCP_CLIENT_ERROR", "INVALID_TOOL_INPUT"].includes(appError.code)) return directFinish("recovery");
    return finish("CART_READY", { ...invalidateApprovals(state), requiresFreshPreview: true }, appError.message);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
