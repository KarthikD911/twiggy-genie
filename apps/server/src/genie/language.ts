import { normalizeAllergen, type Allergen } from "@twiggy/shared";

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

export function parseBudgetRupees(message: string): number | undefined {
  const text = normalizeUserText(message);
  const match =
    text.match(/(?:under|below|within|less than|budget(?: of)?|upto|up to)\s*₹?\s*(\d{2,5})/i) ??
    text.match(/₹\s*(\d{2,5})\s*(?:ke\s+)?(?:andar|under|tak|mein)/i) ??
    text.match(/(\d{2,5})\s*(?:rupaye|rupees|rs\.?)?\s*ke\s+andar/i) ??
    text.match(/(\d{2,5})\s*(?:रुपये|रुपए)?\s*के\s*अंदर/i);
  return match?.[1] ? Number(match[1]) : undefined;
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

export function parseSpiceIntent(message: string): "less" | "more" | "very" | "spicy" | undefined {
  const text = normalizeUserText(message);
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
  const match = text.match(
    /\b(?:raise|increase)\s+(?:the\s+|my\s+)?request\s+budget\s+to\s*₹?\s*(\d{2,5})\b/i,
  );
  return match?.[1] ? Number(match[1]) : undefined;
}

export function parseLiftedAllergens(message: string): Allergen[] {
  const text = normalizeUserText(message).toLowerCase();
  const lifted =
    /\b(no longer allergic to|not allergic to|remove the|you can include|can include)\b/i.test(text) &&
    /\b(restriction|allergic|include|peanuts?|tree nuts?|dairy|milk|gluten|wheat|soy|soya|eggs?|shellfish)\b/i.test(
      text,
    );
  if (!lifted) {
    return [];
  }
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
  const patterns = [
    /\b(peanuts?|tree nuts?|dairy|milk|gluten|wheat|soy|soya|eggs?|shellfish|prawns?|shrimp)\b[^.]{0,24}\b(nahi|nahin|mat|no|not|without|avoid|bilkul nahi)\b/i,
    /\b(no|without|avoid)\s+(peanuts?|tree nuts?|dairy|milk|gluten|wheat|soy|soya|eggs?|shellfish|prawns?|shrimp)\b/i,
    /\ballerg(?:y|ic|ies)\s+to\s+(peanuts?|tree nuts?|dairy|milk|gluten|wheat|soy|soya|eggs?|shellfish|prawns?|shrimp)\b/i,
    /(मूंगफली|मूंगफली|दूध|अंडा|गेहूं).{0,12}(नहीं|मत)/,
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
  if (!negated && !allergic) {
    return [];
  }
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const token = match[1] && normalizeAllergen(match[1]) ? match[1] : match[2];
    const allergen = token ? normalizeAllergen(token) : null;
    if (allergen) found.add(allergen);
  }
  if (found.size === 0) {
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
  return /\b(jaldi|quickly|asap|fast)\b/i.test(text) || /जल्दी/.test(text);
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
  const text = normalizeUserText(message);
  return (
    /^\s*(yes|haan|ha|han|ji)\b/i.test(text) ||
    /\b(place the order|confirm( the)? order|go ahead|order kar do|confirm|approve)\b/i.test(text) ||
    /हाँ|हां|ऑर्डर कर दो|आर्डर कर दो/.test(text)
  );
}
