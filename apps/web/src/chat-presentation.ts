import type { Preview, Cart, ChatMessage, Profile, Recommendation, ToolTrace } from "./types";

export type QuickReply = { label: string; message: string };
const mealReplies: QuickReply[] = [
  { label: "Warm soups", message: "Find soup options within my active filters." },
  { label: "Light bowls", message: "Find rice bowls within my active filters." },
  { label: "Dal & khichdi", message: "Find dal or khichdi options within my active filters." },
  { label: "Browse meals", message: "Show me dinner options within my active filters." },
];

export function quickReplies(content: string): QuickReply[] {
  // Only offer read-only searches, never synthesize consent, changes to
  // restrictions, or a quantity/order instruction from a model reply.
  if (/preview|confirm(?:ation)?|place (?:the|an|your) order|cart (?:was|is|remains|updated)|approve|how many|quantity/i.test(content)) return [];
  if (/catalogue does not include (?:nutri|.*nutrition)|cannot verify.*nutrition|no nutrition (?:data|information)/i.test(content) && content.includes("?")) return mealReplies;
  if (/already shown the matching dishes/i.test(content)) return [
    { label: "Other eligible dishes", message: "Show other eligible dishes" },
    { label: "Try another cuisine", message: "Find South Indian dishes within my active filters." },
  ];
  if (/couldn.t (?:load|complete) the catalogue|catalogue search (?:could not|unavailable)/i.test(content)) return [
    { label: "Retry search", message: "Search again" },
  ];
  if (/couldn.t find a verified match|no verified catalogue dishes matched|no matching dishes|no eligible (?:dish|suggestion)|no longer match the active/i.test(content)) return [
    { label: "Try dosa", message: "Find dosa within my active filters." },
    { label: "Try paneer", message: "Find paneer within my active filters." },
    { label: "Other eligible dishes", message: "Show other eligible dishes" },
  ];
  if (/cannot infer a usual meal|preference memory is opted out|do not have any delivered orders/i.test(content)) return [
    { label: "Something spicy", message: "Find something spicy within my active filters." },
    { label: "Quick dinner", message: "Find a quick dinner within my active filters." },
    { label: "Explore breakfast", message: "Find breakfast options within my active filters." },
  ];
  if (/what kind of food would you like|which cuisine|what cuisine|what would you like to eat|would you prefer.*(?:salad|soup|meal)|what are you craving/i.test(content) && content.includes("?")) return [
    { label: "South Indian", message: "Find South Indian dishes within my active filters." },
    { label: "Chinese", message: "Find Chinese dishes within my active filters." },
    { label: "Comfort food", message: "Find comforting dinner options within my active filters." },
    { label: "Dessert", message: "Find dessert within my active filters." },
  ];
  return [];
}

export function rememberedDish(item: Recommendation): boolean {
  // Only the server's delivered-order provenance marks an item as remembered.
  return /^Ordered \d+ times? in delivered orders\./.test(item.explanation ?? "");
}

export function cardAddBlock(item: Recommendation, cart: Cart | null, profile: Profile | null): string | null {
  if (item.is_open !== true) return "Restaurant is unavailable.";
  if (!cart || !profile) return "Refresh your cart to add items.";
  const diets = [profile.diet, cart.request_diet, cart.effective_diet];
  if (diets.some((diet) => (diet === "jain" && (!item.jain_friendly || item.veg_type !== "veg"))
    || (diet === "veg" && item.veg_type !== "veg") || (diet === "eggetarian" && !["veg", "egg"].includes(item.veg_type)))) {
    return "Does not match your current diet.";
  }
  if (item.allergens.some((allergen) => [...profile.allergens, ...(cart.request_exclude_allergens ?? [])].includes(allergen))) return "Contains an excluded allergen.";
  if (cart.restaurant && cart.restaurant.id !== item.restaurant_id) return "Your cart is from another restaurant.";
  const budgets = [cart.effective_budget, cart.budget, cart.request_budget, profile.budget].filter((value): value is number => value != null);
  if (budgets.length && Math.round((cart.total + (cart.items.find((row) => row.dish_id === item.dish_id)?.unit_price ?? item.price)) * 100) > Math.round(Math.min(...budgets) * 100)) return "Adding this exceeds your current budget.";
  return null;
}

// A restaurant switch is an explicit replacement, never an implicit cart clear.
export function cardSwitchBlock(item: Recommendation, cart: Cart | null, profile: Profile | null): string | null {
  if (!cart || !profile || !cart.restaurant || cart.restaurant.id === item.restaurant_id) return "No restaurant switch needed.";
  if (cart.items.length !== 1) return "Review and remove extra cart items before switching restaurants.";
  return cardAddBlock(item, { ...cart, restaurant: null, items: [], total: 0 }, profile);
}

export function traceSummary(events: ToolTrace[]) {
  const pending = new Map<string, number>();
  let completed = 0, failed = 0;
  for (const event of events) {
    if (event.status === "started") pending.set(event.name, (pending.get(event.name) ?? 0) + 1);
    else if (event.status === "succeeded" || event.status === "failed") {
      if ((pending.get(event.name) ?? 0) > 0) pending.set(event.name, pending.get(event.name)! - 1);
      if (event.status === "succeeded") completed++;
      else failed++;
    }
  }
  const running = [...pending.values()].reduce((a, b) => a + b, 0);
  const mcpSearch = events.some((event) => ["search_restaurants", "get_menu"].includes(event.name) && event.status === "succeeded");
  const direct = events.some((event) => event.name === "catalogue_search");
  const label = running ? "Tool activity in progress" : failed ? "Tool activity · issues reported"
    : direct && mcpSearch ? "Catalogue & MCP activity" : mcpSearch ? "Verified via MCP" : direct && completed ? "Verified catalogue search"
    : "Tool activity";
  return { completed, failed, running, label };
}

// Match the authenticated server history against the exact cached prefix.
// Never attach traces from a different turn after a recovery or chat switch.
export function restoreTurnTraces(rows: ChatMessage[], previous: ChatMessage[] = []): ChatMessage[] {
  let prefixMatches = true;
  return rows.map((row, i) => {
    prefixMatches = prefixMatches && previous[i]?.role === row.role && previous[i]?.content === row.content;
    return prefixMatches && previous[i]?.trace !== undefined ? { ...row, trace: previous[i].trace } : row;
  });
}


// A preview is tied to a particular cart version, not just a matching total.
export function previewMatchesCart(preview: Preview, cart: Cart | null): boolean {
  return Boolean(cart && Number.isInteger(preview.cart_version)
    && preview.cart_version === cart.version && preview.total === cart.total);
}
