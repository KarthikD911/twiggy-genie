import type { ConversationConstraints } from "./state.js";
import {
  mentionsFastDelivery,
  parseBudgetRupees,
  parseEtaMinutes,
  parseExcludedAllergens,
  parseQuantity,
  parseSpiceIntent,
} from "./language.js";

export function mergeConstraints(
  current: ConversationConstraints,
  message: string,
): ConversationConstraints {
  const next = { ...current };
  const budget = parseBudgetRupees(message);
  if (budget !== undefined) {
    next.maxBudgetRupees = budget;
  }
  const eta = parseEtaMinutes(message);
  if (eta !== undefined) {
    next.maxEtaMinutes = eta;
  }
  if (mentionsFastDelivery(message)) {
    next.preferFast = true;
  }
  const spice = parseSpiceIntent(message);
  if (spice === "less") {
    next.spicePreference = Math.max(0, (current.spicePreference ?? 3) - 1);
    if (current.minSpiceLevel !== undefined) {
      const lowered = current.minSpiceLevel - 1;
      if (lowered <= 0) delete next.minSpiceLevel;
      else next.minSpiceLevel = lowered;
    }
  } else if (spice === "very") {
    next.minSpiceLevel = 4;
  } else if (spice === "more") {
    next.minSpiceLevel = Math.min(5, Math.max(current.minSpiceLevel ?? 2, 3) + 1);
  } else if (spice === "spicy") {
    next.minSpiceLevel = 3;
  }
  const quantity = parseQuantity(message);
  if (quantity !== undefined) {
    next.quantity = quantity;
  }
  const excluded = parseExcludedAllergens(message);
  if (excluded.length > 0) {
    next.excludeAllergens = [...new Set([...(current.excludeAllergens ?? []), ...excluded])];
  }
  const dishQuery = message.match(
    /\b(dosa|idli|vada|upma|biryani|paneer|paratha|dessert|rasmalai|jamun|fried rice|noodles)\b/i,
  );
  if (dishQuery?.[1]) {
    next.query = dishQuery[1].toLowerCase();
  }
  if (/\bveg\b|\bvegetarian\b|\bshakahari\b|शाकाहारी/i.test(message)) {
    next.dietHint = "veg";
  }
  return next;
}
