import type { ConversationState } from "./state.js";

const FOOD_HINT =
  /\b(dosa|idli|vada|upma|biryani|paneer|paratha|dessert|lunch|dinner|breakfast|thali|chinese|jain|chicken|prawn|egg|fried rice|noodles|curry|chaat|pizza|burger|meal|spicy|milder|cuisine|south indian|north indian)\b/i;

const RESTAURANT_HINT = /\b(order from|restaurant|menu)\b/i;

const VAGUE_FOOD_REQUEST =
  /\b(something nice|something good|something tasty|something yummy|surprise me|i(?:'| a)?m hungry|food please|(?:get|order|find)(?: me)? (?:some )?(?:food|something)|make it (?:\d+|two|three|four))\b/i;

export function requestNeedsClarification(message: string, state: ConversationState): boolean {
  const text = message.trim();
  if (!text) return true;
  if (FOOD_HINT.test(text) || RESTAURANT_HINT.test(text)) return false;
  if (state.constraints.query || state.constraints.cuisine || state.constraints.minSpiceLevel !== undefined) {
    return false;
  }
  if (/\bmake it (?:\d+|two|three|four)\b/i.test(text) && (state.lastCartItemId || state.cartVersion)) {
    return false;
  }
  return VAGUE_FOOD_REQUEST.test(text);
}

export function clarifyingQuestion(message: string): string {
  if (/\bmake it (?:\d+|two|three|four)\b/i.test(message)) {
    return "What should I make more of?";
  }
  return "What kind of food would you like?";
}
