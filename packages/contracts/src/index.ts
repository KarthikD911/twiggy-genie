import { z } from "zod";
import { CANONICAL_ALLERGENS, DIET_VALUES, SUPPORTED_CITIES } from "@twiggy/shared";

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.literal("twiggy-genie-server"),
  database: z.enum(["connected", "not_configured", "unreachable"]),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const restaurantSearchQuerySchema = z
  .object({
    q: z.string().trim().min(1).optional(),
    query: z.string().trim().min(1).optional(),
    city: z.enum(SUPPORTED_CITIES).optional(),
    cuisine: z.string().trim().min(1).optional(),
    min_rating: z.coerce.number().min(0).max(5).optional(),
    max_price_band: z.coerce.number().int().min(1).max(4).optional(),
    is_open: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === "true")),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.q && value.query && value.q !== value.query) {
      ctx.addIssue({
        code: "custom",
        message: "q and query must match when both are provided.",
      });
    }
  })
  .transform(({ query, q, ...rest }) => ({
    ...rest,
    q: q ?? query,
  }));

export type RestaurantSearchQuery = z.infer<typeof restaurantSearchQuerySchema>;

export const restaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  ordering_available: z.boolean().optional(),
  availability_note: z.string().optional(),
  price_band: z.number().int(),
  lat: z.number(),
  lng: z.number(),
});

export type RestaurantSummary = z.infer<typeof restaurantSummarySchema>;

export const restaurantSearchResponseSchema = z.object({
  restaurants: z.array(restaurantSummarySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type RestaurantSearchResponse = z.infer<typeof restaurantSearchResponseSchema>;

export const apiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;

export const dietSchema = z.enum(DIET_VALUES);
export const allergenSchema = z.enum(CANONICAL_ALLERGENS);

export const signupBodySchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(100),
  display_name: z.string().trim().min(1).max(80),
  city: z.enum(SUPPORTED_CITIES),
  address: z.string().trim().min(3).max(200),
  diet: z.string().trim().min(1),
  allergens: z.array(z.string()).default([]),
  budget: z.number().positive().max(100000).optional(),
});

export const loginBodySchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const evalTokenBodySchema = z.object({
  diet: z.string().trim().min(1),
  allergens: z.array(z.string()).default([]),
  city: z.enum(SUPPORTED_CITIES),
  budget: z.number().positive().max(100000).optional(),
});

export const profilePatchSchema = z.object({
  display_name: z.string().trim().min(1).max(80).optional(),
  city: z.enum(SUPPORTED_CITIES).optional(),
  address: z.string().trim().min(3).max(200).optional(),
  diet: z.string().trim().min(1).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().max(100000).nullable().optional(),
});

// Only authenticated customer settings can explicitly replace temporary restrictions.
export const requestConstraintsPatchSchema = z.object({
  version: z.number().int().positive(),
  diet: z.enum(DIET_VALUES).nullable().optional(),
  budget: z.number().positive().max(100000).nullable().optional(),
  exclude_allergens: z.array(z.enum(CANONICAL_ALLERGENS)).optional(),
}).strict().refine((value) => value.diet !== undefined || value.budget !== undefined || value.exclude_allergens !== undefined,
  "Choose at least one request setting to update.");

export const addCartItemSchema = z.object({
  dish_id: z.string().trim().min(1),
  quantity: z.number().int().positive().max(20).default(1),
  user_id: z.unknown().optional(),
  price: z.unknown().optional(),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().positive().max(20),
  user_id: z.unknown().optional(),
  price: z.unknown().optional(),
});

export const replaceCartItemSchema = z.object({
  expected_cart_version: z.number().int().positive().optional(),
  dish_id: z.string().trim().min(1),
  quantity: z.number().int().positive().max(20).default(1),
});

export const previewOrderSchema = z.object({
  user_id: z.unknown().optional(),
});

export const placeOrderSchema = z.object({
  confirmation_id: z.string().trim().min(1).optional(),
  user_id: z.unknown().optional(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});

export const budgetRequestSchema = z.object({
  budget: z.number().positive().max(100000),
});

export const budgetConfirmSchema = z.object({
  approval_id: z.string().trim().min(1),
});

export const preferenceMemoryPatchSchema = z.object({
  enabled: z.boolean(),
});

export const chatBodySchema = z.object({
  conversation_id: z.string().trim().min(1).optional(),
  message: z.string().trim().min(1).max(4000),
  approve: z.boolean().optional(),
});

export const smartBasketBodySchema = z.object({
  query: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  max_price: z.number().positive().optional(),
  budget: z.number().positive().optional(),
  max_eta_minutes: z.number().positive().optional(),
  spice_preference: z.number().int().min(0).max(5).optional(),
  min_spice_level: z.number().int().min(0).max(5).optional(),
  max_spice_level: z.number().int().min(0).max(5).optional(),
  quantity: z.number().int().positive().max(20).optional(),
  limit: z.number().int().min(1).max(10).optional(),
});

export const menuQuerySchema = z.object({
  q: z.string().trim().min(1).optional(),
  max_price: z.coerce.number().positive().optional(),
  min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});
