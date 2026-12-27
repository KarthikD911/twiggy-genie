import type { Database } from "@twiggy/database";
import { getSmartBasketCatalogue } from "./menu.js";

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

type SearchDish = Pick<RankedDish, "dish_id" | "name" | "cuisine" | "restaurant_name" | "restaurant_id">;

// Normalize only search terms, never safety filters or catalogue identities.
function normalizeSearch(value: string): string {
  return value.normalize("NFKC").toLowerCase()
    .replace(/\b(?:biriyani|biriani|biryanis)\b/g, "biryani")
    .replace(/\b(?:dosha|dhosa|dosas)\b/g, "dosa")
    .replace(/\b(?:panner|panir)\b/g, "paneer")
    .replace(/\b(?:noodels|noodls|noodle)\b/g, "noodles")
    .replace(/\b(?:idly|idlee|idlis)\b/g, "idli")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

const phrase = (text: string, term: string) => Boolean(term) && ` ${text} `.includes(` ${term} `);
const knownCuisines = new Set(["north indian", "south indian", "street food", "seafood", "healthy"]);
const foodFamilies: Record<string, RegExp> = {
  chaat: /\b(?:chaat|bhel puri|pani puri)\b/,
  chinese: /\b(?:chilli paneer|fried rice|kung pao chicken|hakka noodles|manchurian)\b/,
  dessert: /\b(?:brownie|fruit custard|gulab jamun|peanut chikki|rasmalai)\b/,
};

// Relevance is an eligibility gate, not just a scoring preference. Bare food
// queries cannot match restaurant names; restaurant browsing is explicit (or
// a full restaurant name/ID).
export function basketSearchRelevance(dish: SearchDish, rawQuery?: string): number {
  const raw = rawQuery?.trim() ?? "";
  if (!raw) return 0.6;
  const restaurant = normalizeSearch(dish.restaurant_name);
  const id = normalizeSearch(dish.restaurant_id);
  const explicitRestaurant = raw.match(/^restaurant\s*:\s*(.+)$/i);
  if (explicitRestaurant) {
    const term = normalizeSearch(explicitRestaurant[1]!);
    return term && (term === id || phrase(restaurant, term)) ? 0.9 : 0;
  }
  const normalized = normalizeSearch(raw);
  const term = normalized === "street food" ? normalized : normalized.replace(/\s+(?:food|dishes)$/, "");
  if (!term) return 0;
  const name = normalizeSearch(dish.name);
  const baseName = normalizeSearch(dish.name.replace(/\s*\([^)]*\)\s*$/, ""));
  if (name === term || baseName === term) return 1;
  if (phrase(name, term)) return 0.95;
  // Match all requested words in order, allowing intervening menu words
  // (e.g. "veg biryani" → "Veg Dum Biryani"), not arbitrary partial hits.
  const terms = term.split(" ");
  const nameWords = name.split(" ");
  let matched = 0;
  for (const word of nameWords) if (word === terms[matched]) matched += 1;
  if (terms.length > 1 && matched === terms.length) return 0.9;
  const family = foodFamilies[term === "desserts" ? "dessert" : term];
  if (family instanceof RegExp) return family.test(name) ? 0.85 : 0;
  if (knownCuisines.has(term)) return normalizeSearch(dish.cuisine) === term ? 0.85 : 0;
  // Require a complete name or exact ID for implicit restaurant lookup.
  if (term === restaurant || term === id) return 0.9;
  return 0;
}

export function scoreDish(
  dish: Omit<RankedDish, "score" | "explanation">,
  request: SmartBasketRequest,
  budgetRupees: number | null,
  weights = readWeights(),
): { score: number; explanation: string } {
  const relevance = request.query?.trim()
    ? basketSearchRelevance(dish, request.query)
    : request.cuisine?.trim() ? 0.85 : 0.6;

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
  const catalogue = await getSmartBasketCatalogue(db, userId, request);
  const quantity = request.quantity ?? 1;
  const budgetRupees = catalogue.budget;
  const { recommendations, alternatives } = rankBasketCandidates(catalogue.candidates, request, budgetRupees);
  const exactMatch = recommendations.length > 0;

  return {
    exact_match: exactMatch,
    city: catalogue.city,
    applied_constraints: {
      diet: catalogue.diet,
      allergens: catalogue.allergens,
      budget: budgetRupees,
      max_eta_minutes: request.max_eta_minutes ?? null,
      cuisine: request.cuisine ?? null,
      query: request.query ?? null,
      quantity,
    },
    formula: {
      weights: readWeights(),
      tie_breaker: "dish_id ascending",
      note: "Hard constraints and query matching are applied before ranking; name relevance takes priority over score. Diet and listed allergens are never relaxed.",
    },
    recommendations,
    alternatives,
    no_match_message: exactMatch
      ? null
      : "No exact match under your active dietary, allergen, budget and search filters. These restrictions were not relaxed.",
    fees: 0,
  };
}

export function rankBasketCandidates(candidates: Array<Omit<RankedDish, "score" | "explanation">>, request: SmartBasketRequest, budget: number | null) {
  const query = request.query?.trim();
  const eligible = candidates.filter((dish) => dish.is_open === true);
  const rank = (rows: typeof candidates, prioritizeMatch = false) => rows.map((dish) => ({ ...dish, ...scoreDish(dish, request, budget) }))
    .sort((a, b) => (prioritizeMatch ? basketSearchRelevance(b, query) - basketSearchRelevance(a, query) : 0)
      || b.score - a.score || a.dish_id.localeCompare(b.dish_id)).slice(0, request.limit ?? 3);
  const recommendations = rank(eligible.filter((dish) => basketSearchRelevance(dish, query) > 0), Boolean(query));
  const alternatives = recommendations.length || !query ? [] : rank(eligible).map((dish) => ({
    ...dish, explanation: "Other eligible catalogue option, not an exact search match.",
  }));
  return { recommendations, alternatives };
}
