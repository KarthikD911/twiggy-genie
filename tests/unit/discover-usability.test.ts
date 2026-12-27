import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Database } from "@twiggy/database";
import { getSmartBasketCatalogue } from "../../apps/server/src/commerce/menu.ts";
import { rankBasketCandidates } from "../../apps/server/src/commerce/smart-basket.ts";
import { userConversationListQuery } from "../../apps/server/src/genie/conversations.ts";
import { validateDishEligibility } from "../../apps/server/src/guardrails/guard.ts";
import { formatRejectedCartModification } from "../../apps/server/src/genie/cart-modification.ts";

const baseDish = { id: "D001", name: "Paneer Masala", vegType: "veg", jainFriendly: true,
  allergens: [], pricePaise: 20000, spiceLevel: 2, rating: 4, prepMinutes: 10 };
const restaurant = { id: "R100", name: "Demo Kitchen", city: "Bengaluru", cuisine: "North Indian",
  isOpen: true, rating: 4.5, lat: 12.97, lng: 77.59 };
function fixtureDb() {
  const responses = [
    [{ diet: "veg", allergens: ["peanut"], defaultBudgetPaise: 50000 }],
    [{ city: "Bengaluru", latitude: 12.97, longitude: 77.59 }],
    [{ requestBudgetPaise: 25000, requestDiet: "jain", requestExcludeAllergens: ["soy"] }],
    [
      { dish: baseDish, restaurant },
      { dish: { ...baseDish, id: "D002", jainFriendly: false }, restaurant },
      { dish: { ...baseDish, id: "D003", allergens: ["soy"] }, restaurant },
      { dish: { ...baseDish, id: "D004", allergens: ["peanut"] }, restaurant },
      { dish: { ...baseDish, id: "D005", pricePaise: 30000 }, restaurant },
      { dish: { ...baseDish, id: "D006", name: "Idli" }, restaurant: { ...restaurant, id: "R101", cuisine: "South Indian" } },
    ],
  ];
  const select = vi.fn(() => {
    const result = responses.shift()!;
    const chain = { from: () => chain, innerJoin: () => chain, where: () => chain,
      orderBy: () => Promise.resolve(result), then: (resolve: (value: unknown) => void) => Promise.resolve(result).then(resolve) };
    return chain;
  });
  return { db: { select } as unknown as Database, select };
}

describe("Discover and history usability", () => {
  it("reads all eligible dishes in one catalogue query and respects active restrictions", async () => {
    const { db, select } = fixtureDb();
    const result = await getSmartBasketCatalogue(db, "user", {});
    expect(select).toHaveBeenCalledTimes(4);
    expect(result.budget).toBe(250);
    expect(result.diet).toBe("jain");
    expect(result.allergens).toEqual(["peanut", "soy"]);
    expect(result.candidates.map((dish) => dish.dish_id)).toEqual(["D001", "D006"]);
    expect(rankBasketCandidates(result.candidates, { query: "south indian" }, result.budget).recommendations.map((dish) => dish.dish_id)).toEqual(["D006"]);
    const noMatch = rankBasketCandidates(result.candidates, { query: "curry" }, result.budget);
    expect(noMatch.recommendations).toEqual([]);
    expect(noMatch.alternatives).toHaveLength(2);
    expect(noMatch.alternatives[0]?.explanation).toContain("not an exact search match");
  });

  it("keeps restaurant-name coincidences out of dish and craving searches", () => {
    const row = (id: string, name: string, restaurant_name: string, cuisine: string, price = 180, is_open = true) => ({
      dish_id: id, name, restaurant_id: "R" + id, restaurant_name, cuisine, price,
      rating: 4.8, restaurant_rating: 4.8, spice_level: 1, veg_type: "veg",
      jain_friendly: true, allergens: [], delivery_eta_minutes: 25, is_open,
    });
    const rows = [
      row("1", "Fruit Custard", "Dosa Junction 7", "Desserts"),
      row("2", "Dal Makhani", "Chaat House 49", "North Indian"),
      row("3", "Peanut Chikki", "Biryani Express 31", "Desserts"),
      row("4", "Masala Dosa (Regular)", "Sweet Corner 85", "South Indian"),
      row("5", "Veg Dum Biryani", "Royal Co 19", "Biryani"),
      row("6", "Pani Puri", "Urban Junction 109", "Street Food"),
      row("7", "Sprouts Chaat", "Kitchen", "Healthy"),
      row("8", "Veg Hakka Noodles", "Dragon Hub", "Chinese"),
      row("9", "Kadai Paneer", "Chaat House 49", "North Indian"),
      row("10", "Masala Dosa", "Closed Kitchen", "South Indian", 100, false),
      row("11", "Paneer Butter Masala", "Kitchen", "North Indian"),
      row("12", "Pav Bhaji", "Chaat House 49", "Street Food"),
    ];
    const find = (query: string, candidates = rows) => rankBasketCandidates(candidates, { query, limit: 10 }, 200);
    const ids = (query: string) => find(query).recommendations.map(d => d.dish_id);
    expect(ids("Dosa")).toEqual(["4"]);
    expect(ids("dosha")).toEqual(["4"]);
    expect(ids("Biryani")).toEqual(["5"]);
    expect(ids("veg biryani")).toEqual(["5"]);
    expect(ids("Chaat")).toEqual(["7", "6"]);
    expect(ids("Chinese")).toEqual(["8"]);
    expect(ids("Chinese food")).toEqual(["8"]);
    expect(ids("dosa dishes")).toEqual(["4"]);
    expect(ids("Desserts")).toEqual(["1", "3"]);
    expect(ids("paneer masala")).toEqual(["11"]);
    expect(ids("set dosa")).toEqual([]);
    expect(ids("restaurant: Chaat House")).toEqual(["12", "2", "9"]);
    expect(ids("Dosa Junction 7")).toEqual(["1"]);
    expect(ids("noodels")).toEqual(["8"]);
    expect(find("dosa", rows.filter(d => d.dish_id !== "4")).recommendations).toEqual([]);
    expect(find("dosa", rows.filter(d => d.dish_id !== "4")).alternatives.every(d => d.is_open && /not an exact/.test(d.explanation))).toBe(true);
  });

  it("uses an explicit owner-scoped join for first-message titles", () => {
    const db = drizzle.mock() as unknown as Database;
    const query = userConversationListQuery(db, "only-this-user").toSQL();
    expect(query.sql).toContain('distinct on ("messages"."conversation_id")');
    expect(query.sql).toContain('"messages"."conversation_id" = "conversations"."id"');
    expect(query.sql).toContain('"first_user_message"."conversation_id"');
    expect(query.params).toEqual(["only-this-user", "user", "only-this-user"]);
  });

  it("explains a chat-only Jain conflict without suggesting a budget increase", () => {
    const error = validateDishEligibility({ diet: "jain", allergens: [], defaultBudgetPaise: 50000 },
      restaurant, { ...baseDish, jainFriendly: false },
      { savedDiet: "veg", requestDiet: "jain", savedAllergens: [], requestAllergens: [] });
    expect(error.code).toBe("DIET_VIOLATION");
    expect(error.message).toContain("active jain chat dietary restriction");
    const reply = formatRejectedCartModification({ cart: { items: [], total: 0 }, error: error.code, message: error.message });
    expect(reply).not.toContain("higher budget");
    expect(reply).toContain("remove any incompatible cart items");
  });
});
