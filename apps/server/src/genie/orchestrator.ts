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
import { mergeConstraints } from "./constraints.js";
import { clarifyingQuestion, requestNeedsClarification } from "./clarification.js";
import { isUsualRequest, parseQuantity } from "./language.js";
import {
  formatPreferenceMemoryMessage,
  getPreferenceMemory,
} from "../commerce/preference-memory.js";
import { syncCartRequestConstraints } from "../commerce/cart-constraints.js";
import { getDishOfferForUser } from "../commerce/menu.js";
import {
  ambiguousDuplicateDish,
  applyCartConstraintArgs,
  applyConstraintArgs,
  dishConstraintFailure,
  formatGroundedPreview,
  formatGroundedRecommendations,
  isAvailableOrderingChoice,
  mergeRecommendations,
  recommendationMeetsConstraints,
  type VerifiedRecommendation,
} from "./grounding.js";
import type { LlmUsage } from "./llm.js";
import { pacedChatTimeoutMs } from "./rate-limit.js";

export type GenieEvent =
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
  restaurant: { id: string; name: string; rating: number; is_open: boolean },
  source: string,
): VerifiedRecommendation | null {
  const dishId = String(dish.id ?? dish.dish_id ?? "");
  const name = String(dish.name ?? "");
  if (!dishId || !name || !restaurant.is_open) return null;
  return {
    dish_id: dishId,
    name,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    price: Number(dish.price ?? 0),
    rating: Number(dish.rating ?? restaurant.rating ?? 0),
    spice_level: Number(dish.spice_level ?? 0),
    veg_type: String(dish.veg_type ?? ""),
    jain_friendly: Boolean(dish.jain_friendly),
    allergens: Array.isArray(dish.allergens) ? dish.allergens.map(String) : [],
    delivery_eta_minutes: Number(dish.delivery_eta_minutes ?? 0),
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
        },
        "get_menu",
      );
      if (card) cards.push(card);
      if (cards.length >= 6) break;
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
          },
          "search_restaurants",
        );
        if (card) cards.push(card);
        if (cards.length >= 6) return cards;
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
        result: {
          ok: false,
          error: "CONSTRAINT_UNMET",
          message: failure,
        },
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
  const called = await callGenieTool(client, name, constrainedArgs);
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
    emit({ type: "recommendations", source: "genie_tools", recommendations: context.recommendations });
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
  emit({
    type: "tool",
    name: "place_order",
    status: placed.isError ? "failed" : "succeeded",
    duration_ms: placed.durationMs,
    summary: summarizeTool("place_order", placed.structured),
  });

  if (placed.structured.error === "HIGH_VALUE_RECONFIRMATION_REQUIRED") {
    const details = placed.structured.details ?? {};
    const nextPreview: Record<string, unknown> = {
      ...pending.preview,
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
      status: "AWAITING_CONFIRMATION" as const,
      state: invalidateApprovals(state),
      message: placed.structured.message ?? "The order could not be placed.",
    };
  }

  const order = placed.structured.data as { order_id?: string; status?: string; total?: number };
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
  let state = readState(conversation.state);
  let status = (conversation.status as ConversationStatus) || "UNDERSTANDING";
  const wasAwaitingApproval =
    status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION";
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
    state.constraints,
    input.message,
  );
  state = {
    ...state,
    constraints: {
      ...state.constraints,
      ...(synced.requestBudgetPaise === null
        ? {}
        : { maxBudgetRupees: synced.requestBudgetPaise / 100 }),
      excludeAllergens: synced.requestExcludeAllergens,
      ...(synced.requestDiet === "veg" ? { dietHint: "veg" as const } : {}),
    },
  };
  await appendMessage(input.db, conversation.id, "user", input.message);

  const profile = await getProfile(input.db, input.userId);
  const approval = classifyApproval(input.message, Boolean(input.approve));

  const finish = async (
    nextStatus: ConversationStatus,
    nextState: ConversationState,
    message: string,
    usage?: LlmUsage,
  ) => {
    await saveConversationState(input.db, conversation.id, nextStatus, nextState);
    await appendMessage(input.db, conversation.id, "assistant", message);
    input.emit({
      type: "done",
      conversation_id: conversation.id,
      status: nextStatus,
      message,
      ...(usage ? { usage } : {}),
    });
    return { conversationId: conversation.id, status: nextStatus, message, state: nextState };
  };

  if (wasAwaitingApproval && approval.kind === "modify") {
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
  } else if (wasAwaitingApproval && approval.kind === "reject") {
    state = invalidateApprovals(state);
    return finish("CART_READY", state, "Okay, I will not place that order.");
  } else if (approval.kind === "approve" && state.requiresFreshPreview && !state.pendingPreview) {
    return finish("CART_READY", state, formatFreshPreviewRequired());
  } else if (status === "AWAITING_CONFIRMATION" && approval.kind === "approve") {
    return withGenieMcpClient(input.bearerToken, async (client) => {
      const cart = await callGenieTool(client, "view_cart", {});
      const cartData = cart.structured.data as { version?: number } | undefined;
      if (!state.pendingPreview || cartData?.version !== state.pendingPreview.cartVersion) {
        state = invalidateApprovals(state);
        return finish(
          "CART_READY",
          state,
          "The cart changed after the preview, so I need a new preview before placing the order.",
        );
      }
      const placed = await placeApprovedOrder(client, { ...state, previewApproved: true }, input.emit);
      return finish(placed.status, placed.state, placed.message);
    });
  } else if (status === "AWAITING_HIGH_VALUE_CONFIRMATION" && approval.kind === "approve") {
    return withGenieMcpClient(input.bearerToken, async (client) => {
      const placed = await placeApprovedOrder(
        client,
        { ...state, previewApproved: true, highValueApproved: true },
        input.emit,
      );
      return finish(placed.status, placed.state, placed.message);
    });
  } else if (
    (status === "AWAITING_CONFIRMATION" || status === "AWAITING_HIGH_VALUE_CONFIRMATION") &&
    approval.kind === "unclear" &&
    /^(yes|haan|confirm|ok|okay)\b/i.test(input.message.trim()) === false
  ) {
    // Fall through to the model or a clarification if the reply is not an approval.
  }

  if (
    (status === "UNDERSTANDING" || status === "NEEDS_CLARIFICATION") &&
    approval.kind === "unclear" &&
    requestNeedsClarification(input.message, state)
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
    if (recommendations.length > 0) {
      input.emit({ type: "recommendations", source: "genie_tools", recommendations });
    }
    return finish(recommendations.length > 0 ? "RECOMMENDING" : "NEEDS_CLARIFICATION", state, formatPreferenceMemoryMessage(memory));
  }

  const provider = input.provider ?? createConfiguredLlmProvider();
  const history = await listConversationMessages(input.db, conversation.id);
  const memory = await getPreferenceMemory(input.db, input.userId);
  const controller = new AbortController();
  const baseTimeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? env.llmTimeoutMs);
  const timeoutMs = input.provider
    ? baseTimeoutMs
    : pacedChatTimeoutMs(baseTimeoutMs, env.genieMaxToolCalls, env.llmMaxRequestsPerMinute);
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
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
        ...history
          .filter((row) => row.role === "user" || row.role === "assistant")
          .slice(-12)
          .map((row) => ({ role: row.role as "user" | "assistant", content: row.content })),
      ];

      let assistantText = "";
      const usage: LlmUsage = {};
      const toolContext = {
        db: input.db,
        userId: input.userId,
        recommendations: [] as VerifiedRecommendation[],
        sawCatalogueSearch: false,
        cartMutationFailure: null as null | {
          error?: string;
          message?: string;
          details?: Record<string, unknown>;
        },
      };
      for (let step = 0; step < env.genieMaxToolCalls; step += 1) {
        const turn = await provider.streamTurn({
          messages,
          tools,
          signal: controller.signal,
          onToken: (text) => input.emit({ type: "token", text }),
        });
        assistantText += turn.text;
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
          const executed = await executeAllowedTool(
            client,
            call.name,
            parseArgs(call.arguments),
            state,
            input.emit,
            toolContext,
          );
          state = executed.state;
          const wrapped = executed.result as { result?: { ok?: boolean; error?: string; message?: string; details?: Record<string, unknown> } };
          if (
            ["add_to_cart", "update_cart", "remove_from_cart", "replace_cart_item"].includes(call.name) &&
            wrapped.result?.ok === false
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
      }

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
        assistantText = formatGroundedRecommendations(toolContext.recommendations, state.constraints);
        status = "RECOMMENDING";
      } else if (!assistantText.trim()) {
        assistantText = "I used the verified catalogue tools. Tell me how you would like to continue.";
      }

      const reportedUsage =
        usage.prompt_tokens !== undefined || usage.completion_tokens !== undefined || usage.total_tokens !== undefined
          ? usage
          : undefined;
      return finish(status === "UNDERSTANDING" ? "RECOMMENDING" : status, state, assistantText, reportedUsage);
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
    return finish(status, state, appError.message);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
