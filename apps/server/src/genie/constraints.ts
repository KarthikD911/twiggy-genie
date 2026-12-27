import type { ConversationConstraints } from "./state.js";
import {
  isUsualRequest,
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

// Capture the full named dish, not just a token from FOOD_QUERY. Unknown
// names are valid search targets too: a failed match must not become a
// budget-only search. Keep relative requests, settings and memory separate.
function explicitDishQuery(message: string): string | undefined {
  const text = normalizeFoodSearch(message).toLowerCase();
  if (isUsualRequest(text) || isMoreOptionsRequest(text) || isAlternativeRequest(text)) return;
  const request = /(?:^|[.!?]\s+)(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:find|show|suggest|recommend|get|give|search for|look for)(?: me)?\s+|(?:^|[.!?]\s+)(?:i (?:want|need|would like)|i(?:'m| am) (?:looking for|craving)|i'd like|craving|looking for|what about|how about|try|switch to|do you (?:have|serve)|is there(?: any)?|can i (?:get|have))\s+/i;
  const match = request.exec(text);
  if (!match && !FOOD_QUERY.test(text) && !/\b(?:sushi|ramen|tacos?|pasta|lasagna|falafel|shawarma|risotto|steak|dumplings?|bao|pho|burritos?)\b/i.test(text)
      && !/^(?:[a-z]+\s+){0,4}[a-z]+\s+(?:under|below|within)\s*₹?\s*\d/i.test(text)) return;
  if (!match && /\b(?:add|order|buy|remove|replace|cart|checkout|approve|confirm|preview|cancel|budget|allergens?|allergic|reset|clear|change|increase|decrease|raise|lower|instead of|make it)\b/i.test(text)) return;
  if (!match && /^(?:no|without|avoid|not|except)\b/i.test(text)) return;

  let phrase = text.slice(match ? match.index + match[0].length : 0)
    .split(/\s+(?:(?:under|below|within|less than|up to|at most|for|around)\s*₹?\s*\d|(?:in|within|from|at)\s+|(?:without|excluding|avoid|no)\s+|that (?:arrives|costs)|with (?:no|a budget)|and (?:i am|i'm|no|do not|don't|never)|ke andar)|[.!?,;]/i)[0]!.trim();
  phrase = phrase.replace(/^(?:(?:a|an|some|any|the|all(?: of)?|every|available|please|options? for|(?:some(?:thing)?|dishes?|food) (?:like|similar to|related to|with)|mujhe|(?:\d+|one|two|three|four)\s+(?:plates?|portions?|servings?)\s+of|vegetarian|non[- ]?vegetarian|non[- ]?veg|jain|eggetarian|healthy|nutritious|light|comforting|comfort|and|quick|fast|cheap|affordable|mild|very spicy|spicy|not spicy)\s+)+/i, "")
    .replace(/(?:\s+(?:please|chahiye|for me|for (?:one|two|three|four|lunch|dinner|breakfast)|food|dish|dishes|options|recommendations|meal|lunch|dinner|breakfast))+$/i, "").trim();
  if (!phrase || !/^[a-z][a-z\s'-]*$/i.test(phrase)) return;
  if (/\b(?:something|anything|more|other|alternatives?|cheaper|faster|less spicy|my usual|menu|restaurant|recommend|orders?|cart|checkout|preview|approval|no|without|avoid|except|budget|filters?|profile|preferences?|saved diet|active diet|safety receipt|allergens?|allergic|chahiye|khana|kuch|teekha|tikha|chatpata|bhook)\b/i.test(phrase)) return;
  if (/^(?:food|dish|dishes|meal|lunch|dinner|breakfast|desserts?|options?|healthy|comforting|light|spicy|veg|vegetarian|jain|eggetarian|nice|good|tasty|help)$/i.test(phrase)) return;
  if (CUISINES.some((cuisine) => cuisine.toLowerCase() === phrase)) return;
  // Bare prose is not a dish name. A recognized dish should occupy the
  // phrase, or be preceded only by dish-name words, not a sentence.
  if (!match && /\b(?:i|you|we|have|want|need|show|find|is|are|can|should|what|how|why|when|thanks|thank)\b/i.test(phrase)) return;
  return phrase.replace(/\b(?:biryanis|dosas|idlis|noodle)\b/g, (word) => ({ biryanis: "biryani", dosas: "dosa", idlis: "idli", noodle: "noodles" })[word] ?? word);
}

export function isNewFoodRequest(message: string): boolean {
  const text = normalizeFoodSearch(message);
  const newRequest = /\b(find|show|suggest|recommend|give me|looking for|i want|i need|something|chahiye|kuch|bhook lagi)\b/i.test(text) || /कुछ/.test(text) || /^(?:(?:a|some|healthy|comforting|comfort|quick|vegetarian|veg|jain|spicy)\s+)*(?:lunch|dinner|breakfast|dessert|meal|food|chinese food)(?:\s+for me)?(?:\s+(?:under|below|within)\s*₹?\s*\d+)?[.!?]*$/i.test(text);
  const relative = /\b(more spicy|less spicy|more options|cheaper|faster|same|another|instead of|make it|those|that one|this one)\b/i.test(text);
  const foodSwitch = /^(?:what about|how about|try|instead show(?: me)?|switch to)\s+/i.test(text);
  // Category browsing (including bare "all desserts") starts a fresh
  // search just like the unqualified cuisine name.
  const cuisineOnly = CUISINES.some((name) => new RegExp(
    `^(?:(?:all(?: of)?|every|the|available|any|some|a|an|veg|vegetarian|jain)\\s+)*(?:${name === "Desserts" ? "desserts?" : name})(?: food| dishes| options)?(?:\\s+(?:under|below|within|without|excluding|avoid|no)\\b.*)?[.!?]*$`, "i",
  ).test(text));
  const dish = text.match(FOOD_QUERY);
  const bareDish = Boolean(dish && /^(?:(?:a|some|veg|vegetarian|jain|spicy)\s+)*$/i.test(text.slice(0, dish.index)) && /^(?:\s*(?:please|for me|under .+|within .+))?[.!?]*$/i.test(text.slice((dish.index ?? 0) + dish[0].length)));
  return !relative && (Boolean(explicitDishQuery(text)) || /\b(?:find|show|suggest|recommend|give me|i want)\s+(?:me\s+)?(?:something|anything)\b/i.test(text) || (newRequest || bareDish || foodSwitch || cuisineOnly) && (
    FOOD_QUERY.test(text) || CUISINES.some((name) => text.toLowerCase().includes(name.toLowerCase())) || /\b(desserts?|lunch|dinner|breakfast|meal|food|spicy|jain|veg|vegetarian|chinese|healthy|comfort|south indian|north indian|street food|seafood|teekha|tikha|khana|chatpata|bhook|dessert)\b/i.test(text)
  ));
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
  const fullQuery = explicitDishQuery(message);
  if (fullQuery || dishQuery?.[1]) {
    next.query = fullQuery ?? dishQuery![1]!.toLowerCase();
  }
  if (/\beggetarian\b/i.test(message) && !next.dietHint) next.dietHint = "eggetarian";
  if (/\bveg\b|\bvegetarian\b|\bshakahari\b|शाकाहारी/i.test(message) && !/\bnon[- ]?veg(?:etarian)?\b/i.test(message)) {
    if (next.dietHint !== "jain") next.dietHint = "veg";
  }
  if (/\bjain\b/i.test(message)) next.dietHint = "jain";
  return next;
}
