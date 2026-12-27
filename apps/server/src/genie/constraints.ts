import type { ConversationConstraints } from "./state.js";
import {
  mentionsFastDelivery,
  normalizeUserText,
  parseBudgetRupees,
  parseEtaMinutes,
  parseExcludedAllergens,
  parseLiftedAllergens,
  parseQuantity,
  parseRequestBudgetRaise,
  parseSpiceIntent,
} from "./language.js";

// A new food request starts a new search, not a new safety profile.
const FOOD_QUERY = /\b((?:paneer|chicken|veg|vegetable|egg|mutton) biryani|(?:schezwan|veg|vegetable|egg|chicken) fried rice|(?:veg |vegetable )?hakka noodles|masala dosa|kadai paneer|paneer butter masala|chilli paneer|idli sambar|rava upma|dal makhani|jeera rice|chole bhature|pav bhaji|pani puri|fruit custard|gulab jamun|dosa|idli|vada|upma|biryani|paneer|paratha|rasmalai|jamun|fried rice|noodles|salad|soup|khichdi|thali|chole|brownie|curry|pizza|burger|sandwich|chaat|chicken|prawn|dal|rice|noodle|samosa|bhel puri|dabeli|kheer|quinoa|lassi|coffee|tea|fish|momos)\b/i;
const CUISINES = ["South Indian", "North Indian", "Chinese", "Desserts", "Street Food", "Seafood", "Italian", "Mexican", "Japanese", "Thai", "Korean", "Continental"] as const;

// Small, explicit spelling/transliteration aliases for search only. Never use
// fuzzy corrections to change safety preferences or approval language.
export function normalizeFoodSearch(message: string): string {
  return normalizeUserText(message)
    .replace(/\b(?:dosha|dhosha|dhosa)\b/gi, "dosa")
    .replace(/\b(?:biriyani|biriani)\b/gi, "biryani")
    .replace(/\b(?:panner|panir)\b/gi, "paneer")
    .replace(/\b(?:noodels|noodls|nudles)\b/gi, "noodles")
    .replace(/\b(?:chinesee|chines)\b/gi, "Chinese")
    .replace(/\b(?:idly|idlee)\b/gi, "idli")
    .replace(/मसाला\s*डोसा/g, "masala dosa").replace(/डोसा/g, "dosa")
    .replace(/बिरयानी|बिरयानीं/g, "biryani").replace(/पनीर/g, "paneer")
    .replace(/इडली/g, "idli").replace(/नूडल्स/g, "noodles").replace(/खिचड़ी/g, "khichdi")
    .replace(/दाल/g, "dal").replace(/चावल/g, "rice")
    .replace(/चीनी खाना|चाइनीज/g, "Chinese").replace(/मीठा|मिठाई/g, "dessert")
    .replace(/तीखा/g, " spicy ").replace(/खाना/g, " food ").replace(/चाहिए/g, " chahiye ").trim();
}
export function isMoreOptionsRequest(message: string): boolean {
  return /^(?:please\s+)?(?:(?:show|find|give)(?: me)?\s+)?(?:more (?:options|choices|dishes)|other options|aur (?:options|dikhao)|कुछ और|और विकल्प)(?:[.!? ]*)$/i.test(normalizeUserText(message));
}
export function isAlternativeRequest(message: string): boolean {
  return /^(?:please\s+)?(?:show|find|suggest|give me)(?: me)?\s+(?:other eligible dishes|other dishes|other meals|alternatives to .+)(?:[.!? ]*)$/i.test(normalizeUserText(message));
}

export function isNewFoodRequest(message: string): boolean {
  const text = normalizeFoodSearch(message);
  const newRequest = /\b(find|show|suggest|recommend|give me|looking for|i want|i need|something|chahiye|kuch|bhook lagi)\b/i.test(text) || /कुछ/.test(text) || /^(?:(?:a|some|healthy|comforting|comfort|quick|vegetarian|veg|jain|spicy)\s+)*(?:lunch|dinner|breakfast|dessert|meal|food|chinese food)(?:\s+for me)?(?:\s+(?:under|below|within)\s*₹?\s*\d+)?[.!?]*$/i.test(text);
  const relative = /\b(more spicy|less spicy|more options|cheaper|faster|same|another|instead of|make it|those|that one|this one)\b/i.test(text);
  const foodSwitch = /^(?:what about|how about|try|instead show(?: me)?|switch to)\s+/i.test(text);
  const cuisineOnly = CUISINES.some((name) => new RegExp(`^${name}(?: food| dishes)?[.!?]*$`, "i").test(text));
  const dish = text.match(FOOD_QUERY);
  const bareDish = Boolean(dish && /^(?:(?:a|some|veg|vegetarian|jain|spicy)\s+)*$/i.test(text.slice(0, dish.index)) && /^(?:\s*(?:please|for me|under .+|within .+))?[.!?]*$/i.test(text.slice((dish.index ?? 0) + dish[0].length)));
  return (newRequest || bareDish || foodSwitch || cuisineOnly) && !relative && (
    FOOD_QUERY.test(text) || CUISINES.some((name) => text.toLowerCase().includes(name.toLowerCase())) || /\b(desserts?|lunch|dinner|breakfast|meal|food|spicy|jain|veg|vegetarian|chinese|healthy|comfort|south indian|north indian|street food|seafood|teekha|tikha|khana|chatpata|bhook|dessert)\b/i.test(text)
  );
}

// Follow-up recommendations are read-only too. Explicit cart/order actions
// are never inferred from a suggestion request.
export function isReadOnlyFoodRequest(message: string): boolean {
  const text = normalizeFoodSearch(message);
  const question = /^(?:what|which|where|how|can you (?:find|show|suggest|recommend)|could you (?:find|show|suggest|recommend))\b/i.test(text);
  const suggestion = /\b(?:find|show|suggest|recommend|looking for|give me options)\b/i.test(text);
  if (suggestion && /\b(?:do not|don.t|never)\s+(?:add|order|place|change|modify|buy)\b/i.test(text)) return true;
  // A question about what to order isn't an order command. Explicit cart
  // actions still take precedence, including compound recommendation + add.
  if (/\b(?:add|cart|buy|place|checkout|confirm|remove|replace|preview|cancel|approve|make it)\b/i.test(text) || /ऑर्डर कर दो|दो कर दो/.test(text)) return false;
  if (/^(?:please\s+)?(?:order|i (?:want|need|would like) to order)\b/i.test(text)) return false;
  if (/\border\b/i.test(text) && !question && !/\b(?:recommend|suggest|what|which)\b/i.test(text)) return false;
  if (/^(?:yes|haan|हाँ|हां)\b/i.test(text) && /\border\b/i.test(text)) return false;
  return suggestion || (question && /\b(order|eat|food|meal)\b/i.test(text)) || isNewFoodRequest(text) || isMoreOptionsRequest(text) || isAlternativeRequest(message) ||
    /^(?:please\s+)?(?:(?:show(?: me)?|find(?: me)?|suggest|give me)\s+)?(?:anything|something|options?|more options?|other options?|any alternatives?|cheaper|faster|less spicy|more spicy|search again|try again)(?:\b.*)?[.!?]*$/i.test(text) ||
    /\b(?:i(?:'m| am) hungry|surprise me|bhook lagi|kuch (?:accha|achha|teekha|tikha|chatpata))\b/i.test(text) ||
    /कुछ|भूख/.test(message) && /chahiye|food|spicy|dosa|paneer|biryani/.test(text);
}

export function mergeConstraints(
  current: ConversationConstraints,
  message: string,
): ConversationConstraints {
  const next = { ...current };
  const searchText = normalizeFoodSearch(message);
  if (isAlternativeRequest(message)) {
    delete next.query; delete next.cuisine; delete next.mealKind;
  } else if (isNewFoodRequest(message)) {
    for (const key of ["query", "cuisine", "mealKind", "comfort", "maxEtaMinutes", "spicePreference", "minSpiceLevel", "preferFast", "preferCheap", "quantity"] as const) {
      delete next[key];
    }
  }
  const raisedBudget = parseRequestBudgetRaise(message);
  if (raisedBudget !== undefined) {
    next.maxBudgetRupees = raisedBudget;
  } else {
    const budget = parseBudgetRupees(message);
    if (budget !== undefined && (current.maxBudgetRupees === undefined || budget <= current.maxBudgetRupees)) {
      next.maxBudgetRupees = budget;
    }
  }
  const eta = parseEtaMinutes(message);
  if (eta !== undefined) {
    next.maxEtaMinutes = eta;
  }
  if (mentionsFastDelivery(message)) {
    next.preferFast = true;
  }
  if (/\b(cheaper|cheap|lowest price|affordable)\b/i.test(message)) next.preferCheap = true;
  const spice = parseSpiceIntent(message);
  if (spice === "mild") {
    next.spicePreference = 1;
    delete next.minSpiceLevel;
  } else if (spice === "less") {
    // A lower minimum would still allow spice 5. Use a true upper bound.
    next.spicePreference = Math.max(0, (current.minSpiceLevel ?? current.spicePreference ?? 3) - 1);
    delete next.minSpiceLevel;
  } else if (spice) {
    delete next.spicePreference;
    if (spice === "very") next.minSpiceLevel = 4;
    else if (spice === "more") next.minSpiceLevel = Math.min(5, Math.max(current.minSpiceLevel ?? current.spicePreference ?? 2, 3) + 1);
    else next.minSpiceLevel = 3;
  }
  const quantity = parseQuantity(message);
  if (quantity !== undefined) {
    next.quantity = quantity;
  }
  const lifted = parseLiftedAllergens(message);
  if (lifted.length > 0) {
    next.excludeAllergens = (current.excludeAllergens ?? []).filter((allergen) => !lifted.includes(allergen as (typeof lifted)[number]));
    if (next.excludeAllergens.length === 0) {
      delete next.excludeAllergens;
    }
  } else {
    const excluded = parseExcludedAllergens(message);
    if (excluded.length > 0) {
      next.excludeAllergens = [...new Set([...(current.excludeAllergens ?? []), ...excluded])];
    }
  }
  if (/\bcomfort(?:ing)?\b/i.test(message)) next.comfort = true;
  const dishQuery = isAlternativeRequest(message) ? undefined : [...searchText.matchAll(new RegExp(FOOD_QUERY.source, "gi"))].find((match) =>
    !/\b(?:no|without|avoid|not|except|instead of)\s*$/i.test(searchText.slice(0, match.index)));
  const cuisine = isAlternativeRequest(message) ? undefined : CUISINES.find((value) => searchText.toLowerCase().includes(value.toLowerCase()));
  if (!isAlternativeRequest(message) && /\bdesserts?\b/i.test(searchText)) { next.cuisine = "Desserts"; delete next.mealKind; }
  else if (/\b(lunch|dinner|breakfast|main course)\b/i.test(message)) next.mealKind = "main";
  if (cuisine && !/\bdesserts?\b/i.test(searchText)) next.cuisine = cuisine;
  if (dishQuery?.[1]) {
    next.query = dishQuery[1].toLowerCase();
  }
  if (/\beggetarian\b/i.test(message) && !next.dietHint) next.dietHint = "eggetarian";
  if (/\bveg\b|\bvegetarian\b|\bshakahari\b|शाकाहारी/i.test(message) && !/\bnon[- ]?veg(?:etarian)?\b/i.test(message)) {
    if (next.dietHint !== "jain") next.dietHint = "veg";
  }
  if (/\bjain\b/i.test(message)) next.dietHint = "jain";
  return next;
}
