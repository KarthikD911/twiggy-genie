import type { ConversationConstraints } from "./state.js";
import { normalizeFoodSearch } from "./constraints.js";

export type VerifiedRecommendation = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine?: string;
  price: number;
  rating: number;
  spice_level: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  delivery_eta_minutes: number;
  is_open: boolean;
  explanation: string;
};

export function isAvailableOrderingChoice(card: { is_open?: boolean }): boolean {
  return card.is_open === true;
}

export function applyConstraintArgs(
  name: string,
  args: Record<string, unknown>,
  constraints: ConversationConstraints,
): Record<string, unknown> {
  if (name !== "search_restaurants" && name !== "get_menu") {
    return args;
  }

  const next = { ...args };
  if (name === "search_restaurants" && constraints.quantity !== undefined) next.quantity = constraints.quantity;
  if (constraints.maxBudgetRupees !== undefined) {
    const requested = typeof next.max_price === "number" ? next.max_price : constraints.maxBudgetRupees;
    next.max_price = Math.min(requested, constraints.maxBudgetRupees);
    if (name === "search_restaurants") {
      const requestedBudget = typeof next.budget === "number" ? next.budget : constraints.maxBudgetRupees;
      next.budget = Math.min(requestedBudget, constraints.maxBudgetRupees);
    }
  }
  if (constraints.maxEtaMinutes !== undefined) {
    const requestedEta = typeof next.max_eta_minutes === "number" ? next.max_eta_minutes : constraints.maxEtaMinutes;
    next.max_eta_minutes = Math.min(requestedEta, constraints.maxEtaMinutes);
  }
  if (constraints.minSpiceLevel !== undefined) {
    const requestedMin = typeof next.min_spice_level === "number" ? next.min_spice_level : constraints.minSpiceLevel;
    next.min_spice_level = Math.max(requestedMin, constraints.minSpiceLevel);
  } else if (constraints.spicePreference !== undefined) {
    const maximum = Math.min(typeof next.max_spice_level === "number" ? next.max_spice_level : 5, constraints.spicePreference);
    next.max_spice_level = maximum;
    if (typeof next.min_spice_level === "number" && next.min_spice_level > maximum) delete next.min_spice_level;
  }
  if (constraints.query) next.query = constraints.query;
  if (name === "search_restaurants" && constraints.cuisine) {
    next.cuisine = constraints.cuisine;
    if (!constraints.query) delete next.query;
  }
  if (constraints.excludeAllergens && constraints.excludeAllergens.length > 0) {
    const existing = Array.isArray(next.exclude_allergens) ? next.exclude_allergens.map(String) : [];
    next.exclude_allergens = [...new Set([...existing, ...constraints.excludeAllergens])];
  }
  if (constraints.dietHint) next.diet = constraints.dietHint;
  if (name === "search_restaurants") {
    next.is_open = true;
  }
  return next;
}

export function applyCartConstraintArgs(
  name: string,
  args: Record<string, unknown>,
  constraints: ConversationConstraints,
): Record<string, unknown> {
  if (name !== "add_to_cart" && name !== "update_cart") {
    return args;
  }
  const next = { ...args };
  if (constraints.quantity !== undefined && next.quantity === undefined) {
    next.quantity = constraints.quantity;
  }
  return next;
}

export function recommendationMeetsConstraints(
  card: Pick<VerifiedRecommendation, "name" | "price" | "delivery_eta_minutes" | "spice_level"> & {
    allergens?: string[];
    veg_type?: string;
    jain_friendly?: boolean;
    cuisine?: string;
  },
  constraints: ConversationConstraints,
): boolean {
  if (constraints.mealKind === "main" && card.cuisine?.toLowerCase() === "desserts") return false;
  if (constraints.cuisine && card.cuisine?.toLowerCase() !== constraints.cuisine.toLowerCase()) return false;
  if (constraints.dietHint === "jain" && (card.jain_friendly !== true || card.veg_type !== "veg")) return false;
  if (constraints.dietHint === "eggetarian" && !["veg", "egg"].includes(card.veg_type ?? "")) return false;
  if (constraints.dietHint === "veg" && card.veg_type !== "veg") {
    return false;
  }
  if (
    constraints.excludeAllergens?.length &&
    (!Array.isArray(card.allergens) || card.allergens.some((allergen) => constraints.excludeAllergens?.includes(allergen)))
  ) {
    return false;
  }
  if (constraints.maxBudgetRupees !== undefined && card.price * (constraints.quantity ?? 1) > constraints.maxBudgetRupees) {
    return false;
  }
  if (constraints.maxEtaMinutes !== undefined && card.delivery_eta_minutes > constraints.maxEtaMinutes) {
    return false;
  }
  if (constraints.minSpiceLevel !== undefined && card.spice_level < constraints.minSpiceLevel) {
    return false;
  }
  if (
    constraints.minSpiceLevel === undefined &&
    constraints.spicePreference !== undefined &&
    card.spice_level > constraints.spicePreference
  ) {
    return false;
  }
  if (constraints.query) {
    const normalize = (value: string) => normalizeFoodSearch(value).normalize("NFKC").toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const name = normalize(card.name);
    const query = normalize(constraints.query);
    const words = query.split(" ");
    // All requested words must occur in order in the dish name. A
    // restaurant name or an individual word in a compound is not enough.
    let matched = 0;
    for (const word of name.split(" ")) if (word === words[matched]) matched++;
    const chaatFamily = query === "chaat" && /\b(?:bhel puri|pani puri|chaat)\b/.test(name);
    if (!query || (matched !== words.length && !chaatFamily)) return false;
  }
  return true;
}

export function mergeRecommendations(
  current: VerifiedRecommendation[],
  incoming: VerifiedRecommendation[],
): VerifiedRecommendation[] {
  const byId = new Map(current.map((card) => [card.dish_id, card]));
  for (const card of incoming) {
    byId.set(card.dish_id, card);
  }
  return [...byId.values()];
}

// Rank only verified candidates. Avoid six near-identical variants when
// several distinct dishes are eligible; retain each catalogue ID.
export function rankGenieRecommendations(cards: VerifiedRecommendation[], constraints: ConversationConstraints, limit = 6): VerifiedRecommendation[] {
  const comfortDish = /\b(dal|rice|khichdi|dosa|idli|upma|paneer|paratha|thali|noodles|biryani)\b/i;
  const score = (card: VerifiedRecommendation) =>
    ((constraints.comfort || constraints.mealKind === "main") && comfortDish.test(card.name) ? 3 : 0) +
    (constraints.minSpiceLevel !== undefined ? card.spice_level / 5 : 0) +
    card.rating / 5 + (constraints.preferFast ? 3 : 1) * Math.max(0, 1 - card.delivery_eta_minutes / 90) +
    (constraints.maxBudgetRupees ? 0.25 * Math.max(0, 1 - card.price / constraints.maxBudgetRupees) : 0);
  const ranked = cards.filter((card) => isAvailableOrderingChoice(card) && recommendationMeetsConstraints(card, constraints))
    .sort((a, b) => (constraints.preferCheap ? a.price - b.price : 0) || (constraints.preferFast ? a.delivery_eta_minutes - b.delivery_eta_minutes : 0) || score(b) - score(a) || a.dish_id.localeCompare(b.dish_id));
  const names = new Set<string>();
  const distinct: VerifiedRecommendation[] = [];
  const variants: VerifiedRecommendation[] = [];
  for (const card of ranked) {
    const name = card.name.toLowerCase().replace(/\s*\([^)]*\)\s*$/g, "").trim();
    if (names.has(name)) variants.push(card);
    else { names.add(name); distinct.push(card); }
  }
  return [...distinct, ...variants].slice(0, limit);
}

export function formatGroundedRecommendations(
  cards: VerifiedRecommendation[],
  constraints: ConversationConstraints,
  fallback = false,
  contextNote = "",
): string {
  if (cards.length === 0) {
    const parts = [
      constraints.cuisine ? constraints.cuisine : null,
      constraints.query ? constraints.query : null,
      constraints.dietHint === "jain" ? "Jain-friendly dishes" : constraints.dietHint === "veg" ? "vegetarian dishes" : constraints.dietHint === "eggetarian" ? "eggetarian dishes" : null,
      constraints.excludeAllergens?.length ? `excluding ${constraints.excludeAllergens.join(", ")}` : null,
      constraints.maxBudgetRupees !== undefined ? `budget ₹${constraints.maxBudgetRupees}` : null,
      constraints.maxEtaMinutes !== undefined ? `simulated ETA ${constraints.maxEtaMinutes} min` : null,
      constraints.minSpiceLevel !== undefined ? `spice level at least ${constraints.minSpiceLevel}` : constraints.spicePreference !== undefined ? `spice level at most ${constraints.spicePreference}` : null,
    ].filter(Boolean);
    const constraintText = parts.length > 0 ? ` for ${parts.join(" and ")}` : "";
    return `${fallback ? "Genie’s model is temporarily unavailable. " : ""}I couldn’t find a verified match${constraintText}. Your active restrictions are unchanged. I can show other eligible dishes, or you can change a request filter explicitly.${contextNote ? ` ${contextNote}` : ""}`;
  }

  const cheapest = Math.min(...cards.map((card) => card.price));
  const fastest = Math.min(...cards.map((card) => card.delivery_eta_minutes));
  const intro = `${fallback ? "Genie’s model is temporarily unavailable, so I searched the catalogue directly. " : ""}I found ${cards.length} ${cards.length === 1 ? "option" : "options"} matching your active ordering filters, from ₹${cheapest}. The fastest shown has a simulated ETA of ${fastest} min.${contextNote ? ` ${contextNote}` : ""}`;
  const lines = cards.map((card) => {
    const allergens = card.allergens.length > 0 ? card.allergens.join(", ") : "none listed";
    const diet = `${card.veg_type}${card.jain_friendly ? ", Jain-friendly" : ""}`;
    return `- ${card.dish_id} ${card.name} from ${card.restaurant_name}: ₹${card.price}, ${diet}, spice ${card.spice_level}, allergens: ${allergens}, simulated ETA ${card.delivery_eta_minutes} min`;
  });

  return [
    "Verified catalogue options. Prices, restaurant names, dietary details, allergens, and simulated ETAs come from the backend:",
    intro,
    ...lines,
    "These ETAs are simulated estimates from preparation time and the documented travel formula, not live traffic.",
  ].join("\n");
}

export function formatGroundedPreview(preview: Record<string, unknown>): string {
  const restaurant = preview.restaurant && typeof preview.restaurant === "object" ? (preview.restaurant as { name?: unknown }) : null;
  const address = preview.address && typeof preview.address === "object" ? (preview.address as { address?: unknown; city?: unknown }) : null;
  const items = Array.isArray(preview.items) ? preview.items : [];
  const itemLines = items.map((row) => {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    return `- ${String(item.quantity ?? 1)} × ${String(item.name ?? "item")} · ₹${String(item.line_total ?? item.unit_price ?? "?")}`;
  });
  const eta = preview.delivery_eta_minutes ?? "—";
  const addressText = [address?.address, address?.city].filter(Boolean).join(", ") || "the saved delivery address";
  return [
    `Please review this preview for ${String(restaurant?.name ?? "the restaurant")}.`,
    ...itemLines,
    `Total ₹${String(preview.total ?? "?")}.`,
    `Simulated ETA ${String(eta)} min to ${addressText}. This is a simulated estimate, not live traffic.`,
    `Reply "yes, place the order" if you want me to place it.`,
  ].join("\n");
}

export function ambiguousDuplicateDish(
  offer: { id?: string; dish_id?: string; name: string },
  recommendations: Array<Pick<VerifiedRecommendation, "dish_id" | "name">>,
): string | null {
  const dishId = String(offer.dish_id ?? offer.id ?? "");
  if (!dishId || recommendations.length === 0) return null;
  if (recommendations.some((card) => card.dish_id === dishId)) return null;
  const sameName = recommendations.filter((card) => card.name === offer.name);
  if (sameName.length === 0) return null;
  const choices = sameName.map((card) => card.dish_id).join(", ");
  return `${offer.name} matches more than one catalogue dish. Please choose the exact dish ID before I add it. Shown matching IDs: ${choices}. Requested ID ${dishId} was not added.`;
}

export function dishConstraintFailure(
  offer: {
    name: string;
    price: number;
    delivery_eta_minutes: number;
    spice_level?: number;
    allergens?: string[];
    veg_type?: string;
  },
  quantity: number,
  constraints: ConversationConstraints,
): string | null {
  if (constraints.dietHint === "veg" && offer.veg_type && offer.veg_type !== "veg") {
    return `${offer.name} is not vegetarian. The item was not added.`;
  }
  if (
    constraints.excludeAllergens &&
    offer.allergens?.some((allergen) => constraints.excludeAllergens?.includes(allergen))
  ) {
    return `${offer.name} contains a conversation allergen exclusion. The item was not added.`;
  }
  const lineTotal = offer.price * quantity;
  if (
    constraints.minSpiceLevel !== undefined &&
    offer.spice_level !== undefined &&
    offer.spice_level < constraints.minSpiceLevel
  ) {
    return `${offer.name} has spice level ${offer.spice_level}, below the requested minimum of ${constraints.minSpiceLevel}. The item was not added.`;
  }
  if (constraints.minSpiceLevel === undefined && constraints.spicePreference !== undefined && offer.spice_level !== undefined && offer.spice_level > constraints.spicePreference) {
    return `${offer.name} is spicier than the requested maximum of ${constraints.spicePreference}. The item was not added.`;
  }
  if (constraints.maxBudgetRupees !== undefined && lineTotal > constraints.maxBudgetRupees) {
    return `${offer.name} costs ₹${lineTotal}, which is above the ₹${constraints.maxBudgetRupees} budget from this conversation. The item was not added.`;
  }
  if (constraints.maxEtaMinutes !== undefined && offer.delivery_eta_minutes > constraints.maxEtaMinutes) {
    return `${offer.name} has a simulated ETA of ${offer.delivery_eta_minutes} min, which is above the ${constraints.maxEtaMinutes} min limit. The item was not added.`;
  }
  return null;
}
