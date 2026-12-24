import type { ConversationConstraints } from "./state.js";

export function mergeConstraints(
  current: ConversationConstraints,
  message: string,
): ConversationConstraints {
  const next = { ...current };
  const budget = message.match(
    /(?:under|below|within|less than|budget(?: of)?|upto|up to)\s*₹?\s*(\d{2,5})/i,
  );
  if (budget?.[1]) {
    next.maxBudgetRupees = Number(budget[1]);
  }
  const eta = message.match(
    /(?:within|under|in|less than|max(?:imum)?(?: of)?)\s*(\d{1,3})\s*(?:min|mins|minutes)/i,
  );
  if (eta?.[1]) {
    next.maxEtaMinutes = Number(eta[1]);
  }
  if (/\bless spicy\b|\bmilder\b/i.test(message)) {
    next.spicePreference = Math.max(0, (current.spicePreference ?? 3) - 1);
    if (current.minSpiceLevel !== undefined) {
      const lowered = current.minSpiceLevel - 1;
      if (lowered <= 0) delete next.minSpiceLevel;
      else next.minSpiceLevel = lowered;
    }
  } else if (/\b(very|extra|really) spicy\b/i.test(message)) {
    next.minSpiceLevel = 4;
  } else if (/\bspicy\b/i.test(message)) {
    next.minSpiceLevel = 3;
  }
  if (/\bmore spicy\b|\bspicier\b/i.test(message)) {
    next.minSpiceLevel = Math.min(5, Math.max(current.minSpiceLevel ?? 2, 3) + 1);
  }
  const quantity = message.match(/\bmake it (\d+)\b|\b(\d+)\s+(?:of|plates?|orders?)\b/i);
  const quantityValue = quantity?.[1] ?? quantity?.[2];
  if (quantityValue) {
    next.quantity = Number(quantityValue);
  }
  const dishQuery = message.match(
    /\b(dosa|idli|vada|upma|biryani|paneer|paratha|dessert|rasmalai|jamun|fried rice|noodles)\b/i,
  );
  if (dishQuery?.[1]) {
    next.query = dishQuery[1].toLowerCase();
  }
  return next;
}
