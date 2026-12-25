import type { Database } from "@twiggy/database";
import { getProfile } from "../auth/profile.js";
import { AppError } from "../errors.js";
import { getMenu, searchRestaurantsForUser } from "./menu.js";

export type SmartBasketWeights = {
  relevance: number;
  rating: number;
  eta: number;
  spice: number;
  budget: number;
};

export const DEFAULT_SMART_BASKET_WEIGHTS: SmartBasketWeights = {
  relevance: 0.35,
  rating: 0.2,
  eta: 0.2,
  spice: 0.15,
  budget: 0.1,
};

export type SmartBasketRequest = {
  query?: string;
  cuisine?: string;
  max_price?: number;
  budget?: number;
  max_eta_minutes?: number;
  spice_preference?: number;
  min_spice_level?: number;
  max_spice_level?: number;
  quantity?: number;
  limit?: number;
};

export type RankedDish = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  price: number;
  rating: number;
  restaurant_rating: number;
  spice_level: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  delivery_eta_minutes: number;
  is_open: boolean;
  score: number;
  explanation: string;
};

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function readWeights(): SmartBasketWeights {
  return {
    relevance: Number(process.env.SMART_BASKET_WEIGHT_RELEVANCE ?? DEFAULT_SMART_BASKET_WEIGHTS.relevance),
    rating: Number(process.env.SMART_BASKET_WEIGHT_RATING ?? DEFAULT_SMART_BASKET_WEIGHTS.rating),
    eta: Number(process.env.SMART_BASKET_WEIGHT_ETA ?? DEFAULT_SMART_BASKET_WEIGHTS.eta),
    spice: Number(process.env.SMART_BASKET_WEIGHT_SPICE ?? DEFAULT_SMART_BASKET_WEIGHTS.spice),
    budget: Number(process.env.SMART_BASKET_WEIGHT_BUDGET ?? DEFAULT_SMART_BASKET_WEIGHTS.budget),
  };
}

export function scoreDish(
  dish: Omit<RankedDish, "score" | "explanation">,
  request: SmartBasketRequest,
  budgetRupees: number | null,
  weights = readWeights(),
): { score: number; explanation: string } {
  const query = request.query?.trim().toLowerCase() ?? "";
  const cuisine = request.cuisine?.trim().toLowerCase() ?? "";
  let relevance = 0.4;
  if (query && dish.name.toLowerCase().includes(query)) relevance = 1;
  else if (query && dish.cuisine.toLowerCase().includes(query)) relevance = 0.7;
  else if (cuisine && dish.cuisine.toLowerCase() === cuisine) relevance = 0.85;
  else if (!query && !cuisine) relevance = 0.6;

  const rating = clamp(((dish.rating + dish.restaurant_rating) / 2) / 5);
  const etaLimit = request.max_eta_minutes ?? 60;
  const eta = clamp(1 - dish.delivery_eta_minutes / Math.max(etaLimit, 1));
  const spiceTarget = request.spice_preference;
  const spice =
    spiceTarget === undefined ? 0.6 : clamp(1 - Math.abs(dish.spice_level - spiceTarget) / 5);
  const effectiveBudget = request.budget ?? budgetRupees;
  const budget =
    effectiveBudget && effectiveBudget > 0 ? clamp(1 - dish.price / effectiveBudget) : 0.5;

  const score =
    weights.relevance * relevance +
    weights.rating * rating +
    weights.eta * eta +
    weights.spice * spice +
    weights.budget * budget;

  const reasons = [
    `${dish.veg_type}${dish.jain_friendly ? ", Jain-friendly" : ""}`,
    dish.allergens.length > 0 ? `listed allergens: ${dish.allergens.join(", ")}` : "no listed allergens",
    `rated ${dish.rating}`,
    `ETA ${dish.delivery_eta_minutes} min`,
    `₹${dish.price}`,
  ];
  if (spiceTarget !== undefined) {
    reasons.push(`spice ${dish.spice_level} vs preference ${spiceTarget}`);
  }

  return {
    score: Number(score.toFixed(4)),
    explanation: `This is a verified match because it is ${reasons.join(", ")}.`,
  };
}

export async function recommendSmartBasket(
  db: Database,
  userId: string,
  request: SmartBasketRequest,
) {
  const profile = await getProfile(db, userId);
  const quantity = request.quantity ?? 1;
  const budgetRupees =
    request.budget !== undefined
      ? Math.min(request.budget, profile.budget ?? request.budget)
      : profile.budget;

  const search = await searchRestaurantsForUser(db, userId, {
    q: undefined,
    city: profile.city as never,
    cuisine: request.cuisine,
    is_open: true,
    limit: 20,
    offset: 0,
    max_price: request.max_price,
    budget: budgetRupees ?? undefined,
    max_eta_minutes: request.max_eta_minutes,
    min_spice_level: request.min_spice_level,
    max_spice_level: request.max_spice_level,
    quantity,
  });

  const candidates: Array<Omit<RankedDish, "score" | "explanation">> = [];
  for (const restaurant of search.restaurants) {
    let menu;
    try {
      menu = await getMenu(db, userId, restaurant.id, {
        q: request.query,
        max_price: request.max_price,
        min_spice_level: request.min_spice_level,
        max_spice_level: request.max_spice_level,
        max_eta_minutes: request.max_eta_minutes,
        limit: 25,
      });
    } catch (error) {
      if (error instanceof AppError && error.code === "ETA_CONSTRAINT_UNMET") {
        continue;
      }
      throw error;
    }
    if (!restaurant.is_open) continue;
    for (const dish of menu.dishes) {
      const lineTotal = dish.price * quantity;
      if (budgetRupees !== null && lineTotal > budgetRupees) continue;
      if (request.max_price !== undefined && dish.price > request.max_price) continue;
      candidates.push({
        dish_id: dish.id,
        name: dish.name,
        restaurant_id: restaurant.id,
        restaurant_name: restaurant.name,
        cuisine: restaurant.cuisine,
        price: dish.price,
        rating: dish.rating,
        restaurant_rating: restaurant.rating,
        spice_level: dish.spice_level,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
        delivery_eta_minutes: dish.delivery_eta_minutes,
        is_open: true,
      });
    }
  }

  const ranked = candidates
    .map((dish) => {
      const scored = scoreDish(dish, request, budgetRupees);
      return { ...dish, ...scored };
    })
    .sort((left, right) => right.score - left.score || left.dish_id.localeCompare(right.dish_id));

  const limit = request.limit ?? 3;
  const recommendations = ranked.slice(0, limit);
  const exactMatch = recommendations.length > 0;

  return {
    exact_match: exactMatch,
    city: profile.city,
    applied_constraints: {
      diet: profile.diet,
      allergens: profile.allergens,
      budget: budgetRupees,
      max_eta_minutes: request.max_eta_minutes ?? null,
      cuisine: request.cuisine ?? null,
      query: request.query ?? null,
      quantity,
    },
    formula: {
      weights: readWeights(),
      tie_breaker: "dish_id ascending",
      note: "Hard constraints are applied before scoring. Diet and listed allergens are never relaxed.",
    },
    recommendations,
    alternatives: exactMatch
      ? []
      : ranked.slice(0, limit),
    no_match_message: exactMatch
      ? null
      : "No exact match satisfied the saved diet, allergens, budget, availability, and requested filters. Diet and allergen restrictions were not relaxed.",
    fees: 0,
  };
}
