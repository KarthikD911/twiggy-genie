import type { ConversationConstraints } from "./state.js";

export type VerifiedRecommendation = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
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
  } else if (constraints.spicePreference !== undefined && next.max_spice_level === undefined) {
    next.max_spice_level = constraints.spicePreference;
  }
  if (constraints.query && (next.query === undefined || next.query === "")) {
    next.query = constraints.query;
  }
  if (constraints.excludeAllergens && constraints.excludeAllergens.length > 0) {
    const existing = Array.isArray(next.exclude_allergens) ? next.exclude_allergens.map(String) : [];
    next.exclude_allergens = [...new Set([...existing, ...constraints.excludeAllergens])];
  }
  if (name === "search_restaurants" && constraints.dietHint === "veg" && next.diet === undefined) {
    next.diet = "veg";
  }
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
  },
  constraints: ConversationConstraints,
): boolean {
  if (constraints.dietHint === "veg" && card.veg_type && card.veg_type !== "veg") {
    return false;
  }
  if (
    constraints.excludeAllergens &&
    card.allergens &&
    card.allergens.some((allergen) => constraints.excludeAllergens?.includes(allergen))
  ) {
    return false;
  }
  if (constraints.maxBudgetRupees !== undefined && card.price > constraints.maxBudgetRupees) {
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
  if (constraints.query && !card.name.toLowerCase().includes(constraints.query.toLowerCase())) {
    return false;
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

export function formatGroundedRecommendations(
  cards: VerifiedRecommendation[],
  constraints: ConversationConstraints,
): string {
  if (cards.length === 0) {
    const parts = [
      constraints.maxBudgetRupees !== undefined ? `budget ₹${constraints.maxBudgetRupees}` : null,
      constraints.maxEtaMinutes !== undefined ? `simulated ETA ${constraints.maxEtaMinutes} min` : null,
      constraints.minSpiceLevel !== undefined ? `spice level at least ${constraints.minSpiceLevel}` : null,
    ].filter(Boolean);
    const constraintText = parts.length > 0 ? ` for ${parts.join(" and ")}` : "";
    return `No verified catalogue dishes matched the current request${constraintText}. I did not relax the budget, ETA, diet, or allergen rules.`;
  }

  const lines = cards.map((card) => {
    const allergens = card.allergens.length > 0 ? card.allergens.join(", ") : "none listed";
    const diet = `${card.veg_type}${card.jain_friendly ? ", Jain-friendly" : ""}`;
    return `- ${card.dish_id} ${card.name} from ${card.restaurant_name}: ₹${card.price}, ${diet}, spice ${card.spice_level}, allergens: ${allergens}, simulated ETA ${card.delivery_eta_minutes} min`;
  });

  return [
    "Verified catalogue options. Prices, restaurant names, dietary details, allergens, and simulated ETAs come from the backend:",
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
  if (constraints.maxBudgetRupees !== undefined && lineTotal > constraints.maxBudgetRupees) {
    return `${offer.name} costs ₹${lineTotal}, which is above the ₹${constraints.maxBudgetRupees} budget from this conversation. The item was not added.`;
  }
  if (constraints.maxEtaMinutes !== undefined && offer.delivery_eta_minutes > constraints.maxEtaMinutes) {
    return `${offer.name} has a simulated ETA of ${offer.delivery_eta_minutes} min, which is above the ${constraints.maxEtaMinutes} min limit. The item was not added.`;
  }
  return null;
}
