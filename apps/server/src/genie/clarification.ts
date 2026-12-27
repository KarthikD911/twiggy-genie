import type { ConversationState } from "./state.js";
import { isUsualRequest, normalizeUserText, parseQuantity } from "./language.js";

const FOOD_HINT =
  /\b(dosa|idli|vada|upma|biryani|paneer|paratha|dessert|lunch|dinner|breakfast|thali|chinese|jain|chicken|prawn|egg|fried rice|noodles|curry|chaat|pizza|burger|meal|spicy|teekha|tikha|milder|cuisine|south indian|north indian|veg|vegetarian|khana|chahiye)\b/i;

const RESTAURANT_HINT = /\b(order from|restaurant|menu)\b/i;

const VAGUE_FOOD_REQUEST =
  /\b(something nice|something good|something tasty|something yummy|surprise me|i(?:'| a)?m hungry|food please|(?:get|order|find)(?: me)? (?:some )?(?:food|something)|make it (?:\d+|two|three|four)|kuch (?:accha|achha|tasty)|bhook lagi)\b/i;

// The dataset has no nutrition or ingredient-preparation metrics. A broad
// health preference is not a verifiable catalogue filter.
export function mentionsNutrition(message: string): boolean {
  return /\b(healthy|healthier|nutritious|nutrition|low[- ]calorie|high[- ]protein|calories?|kcal|macros?|protein|carbs?|sodium)\b/i.test(normalizeUserText(message));
}

// A numerical nutrition target is not verifiable. Never treat it as money or
// silently substitute dishes that have not been checked against that target.
export function hasNutritionTarget(message: string): boolean {
  return /\b\d+(?:\.\d+)?\s*(?:kcal|calories?|(?:g|grams?|mg|milligrams?)\s*(?:of\s+)?(?:protein|carbs?|fat|sodium|sugar))\b/i.test(normalizeUserText(message));
}

export function isBroadHealthRequest(message: string): boolean {
  const text = normalizeUserText(message);
  return mentionsNutrition(text)
    && !/\b(salad|soup|dosa|idli|upma|dal|rice|biryani|paneer|thali|sandwich|wrap|fruit|smoothie|oats|khichdi)\b/i.test(text);
}

export function isBroadComfortRequest(message: string): boolean {
  return /\bcomfort(?:ing)?\b/i.test(message) && !/\b(dosa|idli|upma|dal|rice|biryani|paneer|thali|khichdi|noodles|paratha)\b/i.test(message);
}

export function requestNeedsClarification(message: string, state: ConversationState): boolean {
  const text = normalizeUserText(message);
  if (!text) return true;
  if (isUsualRequest(text)) return false;
  if (hasNutritionTarget(text)) return true;
  if (isBroadHealthRequest(text) || isBroadComfortRequest(text)) return false;
  if (FOOD_HINT.test(text) || RESTAURANT_HINT.test(text) || /खाना|चाहिए|तीखा/.test(text)) return false;
  if (state.constraints.query || state.constraints.cuisine || state.constraints.minSpiceLevel !== undefined) {
    return false;
  }
  if (
    (/\bmake it (?:\d+|two|three|four)\b/i.test(text) || parseQuantity(text) !== undefined) &&
    (state.lastCartItemId || state.cartVersion)
  ) {
    return false;
  }
  return VAGUE_FOOD_REQUEST.test(text);
}

export function clarifyingQuestion(message: string): string {
  if (hasNutritionTarget(message)) {
    return "The catalogue does not include nutrition information, so I cannot verify that nutrition target. Would you like meal options based on your budget, diet and listed allergens instead?";
  }
  if (/\bmake it (?:\d+|two|three|four)\b/i.test(message) || parseQuantity(message) !== undefined) {
    return "What should I make more of?";
  }
  return "What kind of food would you like?";
}
