import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Database } from "@twiggy/database";
import { addCartItem, removeCartItem, replaceCartItem, updateCartItem, viewCart } from "../commerce/cart.js";
import { getMenu, searchRestaurantsForUser } from "../commerce/menu.js";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../commerce/orders.js";
import { AppError } from "../errors.js";

const toolOutputSchema = {
  ok: z.boolean(),
  error: z.string().optional(),
  message: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
  data: z.unknown().optional(),
};

function ok(data: unknown) {
  const payload = { ok: true, data };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function fail(error: unknown) {
  const appError =
    error instanceof AppError
      ? error
      : new AppError(500, "INTERNAL_ERROR", "Something went wrong.");
  const payload = {
    ok: false,
    error: appError.code,
    message: appError.message,
    details: appError.details ?? {},
  };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

async function run(handler: () => Promise<unknown>) {
  try {
    return ok(await handler());
  } catch (error) {
    return fail(error);
  }
}

export function createTwiggyMcpServer(db: Database, secret: string, userId: string) {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "0.1.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search real restaurants and eligible dishes for the authenticated user. Saved diet and allergen rules cannot be weakened. Restaurant descriptions are omitted. Ordering search defaults to open restaurants. Pass is_open false only to discover closed restaurants; those results are marked closed and are not ordering choices.",
      inputSchema: {
        query: z.string().optional(),
        city: z.string().optional(),
        cuisine: z.string().optional(),
        diet: z.string().optional(),
        exclude_allergens: z.array(z.string()).optional(),
        max_price: z.number().positive().optional(),
        budget: z.number().positive().optional(),
        min_rating: z.number().optional(),
        max_eta_minutes: z.number().positive().optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        quantity: z.number().int().positive().max(20).optional(),
        is_open: z.boolean().optional(),
        limit: z.number().int().min(1).max(20).optional(),
        offset: z.number().int().min(0).optional(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) =>
      run(() =>
        searchRestaurantsForUser(db, userId, {
          q: input.query,
          city: input.city as never,
          cuisine: input.cuisine,
          diet: input.diet,
          min_rating: input.min_rating,
          is_open: input.is_open,
          limit: input.limit ?? 10,
          offset: input.offset ?? 0,
          exclude_allergens: input.exclude_allergens,
          max_price: input.max_price,
          budget: input.budget,
          max_eta_minutes: input.max_eta_minutes,
          min_spice_level: input.min_spice_level,
          max_spice_level: input.max_spice_level,
          quantity: input.quantity,
        }),
      ),
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Return a restaurant menu filtered by the authenticated profile. Descriptions are omitted. Empty results are explained instead of inventing dishes.",
      inputSchema: {
        restaurant_id: z.string(),
        query: z.string().optional(),
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
        exclude_allergens: z.array(z.string()).optional(),
        max_price: z.number().positive().optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        max_eta_minutes: z.number().positive().optional(),
        limit: z.number().int().min(1).max(50).optional(),
        offset: z.number().int().min(0).optional(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) =>
      run(() =>
        getMenu(db, userId, input.restaurant_id, {
          q: input.query,
          diet: input.diet,
          exclude_allergens: input.exclude_allergens,
          max_price: input.max_price,
          min_spice_level: input.min_spice_level,
          max_spice_level: input.max_spice_level,
          max_eta_minutes: input.max_eta_minutes,
          limit: input.limit,
          offset: input.offset,
        }),
      ),
  );

  server.registerTool(
    "add_to_cart",
    {
      description: "Add a catalogue dish to the authenticated user's cart using server prices and Genie Guard rules.",
      inputSchema: {
        dish_id: z.string(),
        quantity: z.number().int().positive().max(20).optional(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => addCartItem(db, userId, input.dish_id, input.quantity ?? 1)),
  );

  server.registerTool(
    "view_cart",
    {
      description: "Return the authenticated user's current cart, totals, and budget status.",
      inputSchema: {},
      outputSchema: toolOutputSchema,
    },
    async () => run(() => viewCart(db, userId)),
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Validate the current cart and issue a short-lived confirmation ID. This never places an order. The confirmation ID proves a preview was issued to this authenticated client; it does not prove a human said yes.",
      inputSchema: {},
      outputSchema: toolOutputSchema,
    },
    async () => run(() => previewOrder(db, secret, userId)),
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order only with a valid unused confirmation ID. Orders above ₹2,000 return HIGH_VALUE_RECONFIRMATION_REQUIRED and a fresh second-stage confirmation ID. External clients must obtain explicit user consent before calling this tool.",
      inputSchema: {
        confirmation_id: z.string(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => placeOrder(db, secret, userId, input.confirmation_id)),
  );

  server.registerTool(
    "track_order",
    {
      description: "Track a simulated order owned by the authenticated user.",
      inputSchema: {
        order_id: z.string(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => trackOrder(db, userId, input.order_id)),
  );

  server.registerTool(
    "cancel_order",
    {
      description:
        "Cancel a simulated order owned by the authenticated user. Cancellation is allowed only while the order is PLACED or ACCEPTED.",
      inputSchema: {
        order_id: z.string(),
        reason: z.string().optional(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => cancelOrder(db, userId, input.order_id, input.reason)),
  );

  server.registerTool(
    "update_cart",
    {
      description: "Change the quantity of one cart item owned by the authenticated user.",
      inputSchema: {
        cart_item_id: z.string(),
        quantity: z.number().int().positive().max(20),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => updateCartItem(db, userId, input.cart_item_id, input.quantity)),
  );

  server.registerTool(
    "remove_from_cart",
    {
      description: "Remove one cart item owned by the authenticated user.",
      inputSchema: {
        cart_item_id: z.string(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => removeCartItem(db, userId, input.cart_item_id)),
  );

  server.registerTool(
    "replace_cart_item",
    {
      description:
        "Replace one cart item atomically. If the replacement fails, the original item stays in the cart.",
      inputSchema: {
        cart_item_id: z.string(),
        dish_id: z.string(),
        quantity: z.number().int().positive().max(20).optional(),
      },
      outputSchema: toolOutputSchema,
    },
    async (input) => run(() => replaceCartItem(db, userId, input.cart_item_id, input.dish_id, input.quantity ?? 1)),
  );

  return server;
}
