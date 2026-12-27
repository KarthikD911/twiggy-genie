import type { Diet } from "@twiggy/shared";
import { CANONICAL_ALLERGENS, normalizeAllergen, type Allergen } from "@twiggy/shared";

const HINDI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

const NUMBER_WORDS: Record<string, number> = {
  ek: 1,
  one: 1,
  do: 2,
  two: 2,
  teen: 3,
  three: 3,
  char: 4,
  four: 4,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
};

export function normalizeUserText(message: string): string {
  return message.replace(/[०-९]/g, (digit) => HINDI_DIGITS[digit] ?? digit).trim();
}

// Require a complete numeric amount (including optional Indian currency
// punctuation), not a truncated prefix of a decimal or comma-separated value.
const MONEY_AMOUNT = String.raw`(\d{1,6}(?:,\d{2,3})*(?:\.\d{1,2})?)(?!\d|[,.]\d)`;
const MONEY_UNIT = String.raw`(?:₹|rs\.?|inr|rupees?)?\s*`;
const NON_MONEY_UNIT = String.raw`(?!\s*(?:mins?\b|minutes?\b|hrs?\b|hours?\b|calories?\b|kcal\b|grams?\b|mg\b|g\b|मिनट|घंटे))`;
function moneyAmount(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const amount = Number(raw.replaceAll(",", ""));
  return Number.isFinite(amount) && amount >= 1 && amount <= 100000 ? amount : undefined;
}

export function parseBudgetRupees(message: string): number | undefined {
  const text = normalizeUserText(message);
  const patterns = [
    new RegExp(String.raw`(?:under|below|within|less than|budget(?: of| is| at)?|upto|up to)\s*` + MONEY_UNIT + MONEY_AMOUNT + NON_MONEY_UNIT, "i"),
    new RegExp(String.raw`₹\s*` + MONEY_AMOUNT + String.raw`\s*(?:ke\s+)?(?:andar|under|tak|mein)`, "i"),
    new RegExp(MONEY_AMOUNT + String.raw`\s*(?:rupaye|rupees|rs\.?)?\s*ke\s+andar`, "i"),
    new RegExp(MONEY_AMOUNT + String.raw`\s*(?:रुपये|रुपए|रुपएँ)?\s*के\s*अंदर`, "i"),
  ];
  for (const pattern of patterns) {
    const amount = moneyAmount(text.match(pattern)?.[1]);
    if (amount !== undefined) return amount;
  }
  return undefined;
}

export function parseEtaMinutes(message: string): number | undefined {
  const text = normalizeUserText(message);
  const match =
    text.match(/(?:within|under|in|less than|max(?:imum)?(?: of)?)\s*(\d{1,3})\s*(?:min|mins|minutes)/i) ??
    text.match(/(\d{1,3})\s*(?:min|mins|minutes|minute)\s*(?:mein|me|andar|में)/i) ??
    text.match(/(\d{1,3})\s*(?:मिनट)\s*(?:में|के अंदर)?/i);
  return match?.[1] ? Number(match[1]) : undefined;
}

export function parseQuantity(message: string): number | undefined {
  const text = normalizeUserText(message);
  const makeIt = text.match(/\bmake it (ek|do|teen|char|one|two|three|four|\d+)\b/i);
  if (makeIt?.[1]) {
    return NUMBER_WORDS[makeIt[1].toLowerCase()] ?? Number(makeIt[1]);
  }
  const explicit = text.match(/\bmake it (\d+)\b|\b(\d+)\s+(?:of|plates?|orders?)\b/i);
  if (explicit?.[1] || explicit?.[2]) {
    return Number(explicit[1] ?? explicit[2]);
  }
  const hinglish = text.match(
    /\b(ek|do|teen|char|one|two|three|four|\d+)\s+(?:kar do|kardo|karo|plates?|piece)\b/i,
  );
  if (hinglish?.[1]) {
    return NUMBER_WORDS[hinglish[1].toLowerCase()] ?? Number(hinglish[1]);
  }
  const hindi = text.match(/(एक|दो|तीन|चार)\s*(?:कर दो|करदो|प्लेट)/);
  if (hindi?.[1]) {
    return NUMBER_WORDS[hindi[1]];
  }
  return undefined;
}

export function parseSpiceIntent(message: string): "mild" | "less" | "more" | "very" | "spicy" | undefined {
  const text = normalizeUserText(message);
  if (/\b(not spicy|non[- ]spicy|no spice|mild|plain|teekha nahi|tikha nahi)\b/i.test(text) || /तीखा नहीं/.test(text)) return "mild";
  if (/\b(kam teekha|kam tikha|less spicy|milder|कम तीखा)\b/i.test(text) || /कम\s*तीखा/.test(text)) {
    return "less";
  }
  if (/\b(zyada teekha|jyada teekha|more spicy|spicier|ज़्यादा तीखा|ज्यादा तीखा)\b/i.test(text)) {
    return "more";
  }
  if (/\b(very|extra|really) spicy\b|\bbahut teekha\b|\bबहुत तीखा\b/i.test(text) || /बहुत\s*तीखा/.test(text)) {
    return "very";
  }
  if (/\bspicy\b|\bteekha\b|\btikha\b|\bतीखा\b/i.test(text) || /तीखा/.test(text)) {
    return "spicy";
  }
  return undefined;
}

export function parseRequestBudgetRaise(message: string): number | undefined {
  const text = normalizeUserText(message);
  const match = text.match(new RegExp(
    String.raw`^(?:please\s+)?(?:raise|increase|change|set)\s+(?:the\s+|my\s+)?(?:request\s+)?budget\s+to\s*` +
      MONEY_UNIT + MONEY_AMOUNT + String.raw`(?:\s*(?:rupees|rs\.?))?[.!]?$`, "i"));
  return moneyAmount(match?.[1]);
}

export function parseRequestDietChange(message: string): Diet | null | undefined {
  const text = normalizeUserText(message).trim().replace(/[.!?]+$/, "");
  if (/^(?:please\s+)?(?:(?:reset|clear|remove) (?:the |my )?(?:active |request |temporary )?diet(?: restriction)?|use (?:my |the )?saved diet)$/i.test(text)) return null;
  const match = text.match(/^(?:please\s+)?(?:change|set) (?:the |my )?(?:active |request |temporary )?diet to (jain|veg|vegetarian|eggetarian|nonveg|non-vegetarian)$/i);
  if (!match?.[1]) return undefined;
  const diet = match[1].toLowerCase();
  return diet === "vegetarian" ? "veg" : diet === "non-vegetarian" ? "nonveg" : diet as Diet;
}

export function isRequestBudgetReset(message: string): boolean {
  return /^(?:please\s+)?(?:(?:reset|clear|remove) (?:the |my )?(?:active |request |temporary )?budget(?: restriction)?|use (?:my |the )?saved budget)[.!?]*$/i.test(normalizeUserText(message).trim());
}

export function parseLiftedAllergens(message: string): Allergen[] {
  const text = normalizeUserText(message).toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").trim();
  // Clear only request exclusions: saved profile allergies are always enforced.
  // Match a complete, explicit correction, never a question, quote or mixed request.
  const noAllergies = String.raw`(?:(?:i am|i'm|im) (?:not|no longer) allergic to anything|i have no allergies|i (?:don't have|dont have|do not have) (?:any )?allergies)`;
  const clearAll = String.raw`(?:remove|clear|reset) (?:all )?(?:my |the )?(?:active |request |temporary |chat )?(?:allergen(?:s| exclusions?| restrictions?)?|allerg(?:y|ies)(?: exclusions?| restrictions?)?)(?: (?:filters|exclusions|restrictions))?`;
  if (new RegExp(String.raw`^(?:please )?(?:` + clearAll + String.raw`(?:[,.]? ` + noAllergies + String.raw`)?|` + noAllergies + String.raw`)[.!]*$`, "i").test(text)) {
    return [...CANONICAL_ALLERGENS];
  }
  const target = String.raw`(?:peanuts?|tree nuts?|dairy|milk|gluten|wheat|soy|soya|eggs?|shellfish|prawns?|shrimp)`;
  const list = target + String.raw`(?:(?:,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)` + target + String.raw`)*`;
  const command = new RegExp(String.raw`^(?:please )?(?:(?:i am |i'm |im )?(?:no longer allergic to|not allergic to)|remove(?: the)?|you can include|can include)\s+` + list + String.raw`(?:\s+(?:restrictions?|exclusions?))?[.!]*$`, "i");
  if (!command.test(text)) return [];
  const found = new Set<Allergen>();
  const aliasHits = [
    ["peanut", /\bpeanuts?\b/i],
    ["tree_nut", /\btree nuts?\b/i],
    ["dairy", /\b(dairy|milk)\b/i],
    ["gluten", /\b(gluten|wheat)\b/i],
    ["soy", /\b(soy|soya)\b/i],
    ["egg", /\beggs?\b/i],
    ["shellfish", /\b(shellfish|prawns?|shrimp)\b/i],
  ] as const;
  for (const [alias, pattern] of aliasHits) {
    if (pattern.test(text)) {
      const allergen = normalizeAllergen(alias);
      if (allergen) found.add(allergen);
    }
  }
  return [...found];
}

export function parseExcludedAllergens(message: string): Allergen[] {
  if (parseLiftedAllergens(message).length > 0) {
    return [];
  }
  const text = normalizeUserText(message).toLowerCase();
  const found = new Set<Allergen>();
  const allergen = String.raw`(?:peanuts?|tree[ _-]?nuts?|dairy|milk|gluten|wheat|soy|soya|eggs?|shellfish|prawns?|shrimp)`;
  // Consume the whole explicitly excluded list, not just its first term.
  // Separate clauses (e.g. "no peanuts, dairy is fine") are not relaxation
  // commands; saved restrictions still cannot be lifted here.
  const separator = String.raw`(?:\s*,\s*(?:(?:and|or|aur)\s+)?|\s+(?:and|or|aur|ya)\s+|\s*&\s*)`;
  const list = `(${allergen}(?:${separator}${allergen})*)`;
  const patterns = [
    new RegExp(String.raw`\b(?:no|without|avoid|allerg(?:y|ic|ies)\s+to)\s+` + list + String.raw`\b`, "gi"),
    new RegExp(String.raw`\b` + list + String.raw`\s+(?:bilkul\s+)?(?:nahi|nahin|mat|allerg(?:y|ies))\b`, "gi"),
    new RegExp(String.raw`\b(` + allergen + String.raw`)\s*[- ]?free\b`, "gi"),
  ];
  const aliasHits = [
    ["peanut", /\bpeanuts?\b|मूंगफली/i],
    ["tree_nut", /\btree nuts?\b/i],
    ["dairy", /\b(dairy|milk)\b|दूध/i],
    ["gluten", /\b(gluten|wheat)\b|गेहूं/i],
    ["soy", /\b(soy|soya)\b/i],
    ["egg", /\beggs?\b|अंडा/i],
    ["shellfish", /\b(shellfish|prawns?|shrimp)\b/i],
  ] as const;

  const negated =
    /\b(nahi|nahin|bilkul nahi|mat|no|not|without|avoid)\b/i.test(text) || /नहीं|मत/.test(text);
  const allergic = /\ballerg(?:y|ic|ies)\b/i.test(text) || /एलर्जी/.test(text);
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      for (const term of (match[1] ?? "").matchAll(new RegExp(allergen, "gi"))) {
        const canonical = normalizeAllergen(term[0].replace(/tree[ _-]?nuts?/i, "tree nuts"));
        if (canonical) found.add(canonical);
      }
    }
  }
  if (found.size === 0 && (negated || allergic)) {
    for (const [alias, pattern] of aliasHits) {
      if (pattern.test(text)) {
        const allergen = normalizeAllergen(alias);
        if (allergen) found.add(allergen);
      }
    }
  }
  return [...found];
}

export function mentionsFastDelivery(message: string): boolean {
  const text = normalizeUserText(message);
  return /\b(jaldi|quickly|quick|asap|fast|faster)\b/i.test(text) || /जल्दी/.test(text);
}

export function isUsualRequest(message: string): boolean {
  const text = normalizeUserText(message).toLowerCase();
  return (
    /\b(my usual|the usual|same as last time|same as before|jo pehle|wahi jo pehle|mera usual)\b/i.test(text) ||
    /मेरा\s*यूज़ुअल|पहले\s*वाला/.test(text)
  );
}

export function hasModificationLanguage(message: string): boolean {
  const text = normalizeUserText(message);
  return (
    /\b(but|make it|change|remove|add|instead|after|if|less|more|cheaper|wait|maybe|not yet|address|lekin|magar|ruko|ruk|do kar do|kam teekha|jaldi)\b/i.test(
      text,
    ) ||
    /लेकिन|मगर|रुको|दो कर दो|कम तीखा/.test(text) ||
    parseQuantity(text) !== undefined
  );
}

export function hasNegativeLanguage(message: string): boolean {
  const text = normalizeUserText(message);
  return (
    /^\s*(no|nahi|nahin|mat)\b/i.test(text) ||
    /\b(do not|don't|cancel|stop|nahi|nahin|ruko)\b/i.test(text) ||
    /नहीं|मत|रुको/.test(text)
  );
}

export function hasApprovalLanguage(message: string): boolean {
  const text = normalizeUserText(message).toLowerCase().replace(/[,.!।]+/g, " ").replace(/\s+/g, " ").trim();
  // Every part of the reply must be affirmative/authorization language.
  // "Yes, show me desserts" or "Can you confirm the price?" is not consent.
  const phrase = "(?:yes|haan|ha|han|ji|हाँ|हां|please|i approve|approve|confirm|go ahead|(?:place|confirm|approve) (?:the |this |my )?(?:simulated )?order(?: now)?|order kar do|confirm order|ऑर्डर कर दो|आर्डर कर दो)";
  return new RegExp(`^${phrase}(?: ${phrase})*$`, "i").test(text) && /(?:yes|haan|ha|han|ji|हाँ|हां|approve|confirm|go ahead|place|order kar do|ऑर्डर कर दो|आर्डर कर दो)/i.test(text);
}
