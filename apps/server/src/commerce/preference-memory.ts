import { eq, inArray } from "drizzle-orm";
import {
  dishes,
  orderItems,
  restaurants,
  userPreferences,
  type Database,
} from "@twiggy/database";
import { getProfile } from "../auth/profile.js";
import { getDishOfferForUser } from "./menu.js";
import { listOrders } from "./orders.js";
import { AppError } from "../errors.js";

export type PreferenceMemorySuggestion = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  price: number;
  spice_level: number;
  rating: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  delivery_eta_minutes: number;
  order_count: number;
  explanation: string;
};

export type PreferenceMemoryView = {
  enabled: boolean;
  cleared_at: string | null;
  data_used: string;
  completed_order_count: number;
  frequent_dishes: Array<{ dish_id: string; name: string; order_count: number }>;
  preferred_cuisines: Array<{ cuisine: string; order_count: number }>;
  favorite_restaurants: Array<{ restaurant_id: string; name: string; order_count: number }>;
  typical_spend_rupees: number | null;
  preferred_spice_level: number | null;
  suggestions: PreferenceMemorySuggestion[];
  unavailable: Array<{ dish_id: string; name: string; reason: string }>;
};

const DATA_USED =
  "Preference memory uses only this account’s delivered simulated orders: dish IDs, names, restaurants, cuisines, quantities, spice levels, and totals. It does not use another user’s orders, cancelled orders, in-progress orders, or invented habits. Suggestions are rechecked against the current restaurant availability, diet, allergens, budget, and price. Memory never places an order.";

async function loadMemorySettings(db: Database, userId: string) {
  const rows = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const preferences = rows[0];
  if (!preferences) {
    throw new AppError(404, "PROFILE_NOT_FOUND", "The authenticated profile could not be loaded.");
  }
  return preferences;
}

export async function getPreferenceMemory(db: Database, userId: string): Promise<PreferenceMemoryView> {
  const preferences = await loadMemorySettings(db, userId);
  const profile = await getProfile(db, userId);
  const listed = await listOrders(db, userId);
  const clearedAt = preferences.preferenceMemoryClearedAt;
  const completed = listed.orders.filter((order) => {
    if (order.status !== "DELIVERED") return false;
    if (!clearedAt) return true;
    const deliveredAt = order.history.find((entry) => entry.status === "DELIVERED")?.at;
    return deliveredAt ? new Date(deliveredAt) > clearedAt : false;
  });

  const empty: PreferenceMemoryView = {
    enabled: preferences.preferenceMemoryEnabled,
    cleared_at: clearedAt ? clearedAt.toISOString() : null,
    data_used: DATA_USED,
    completed_order_count: completed.length,
    frequent_dishes: [],
    preferred_cuisines: [],
    favorite_restaurants: [],
    typical_spend_rupees: null,
    preferred_spice_level: null,
    suggestions: [],
    unavailable: [],
  };

  if (!preferences.preferenceMemoryEnabled) {
    return {
      ...empty,
      completed_order_count: 0,
      data_used: `${DATA_USED} Memory is currently opted out, so completed-order suggestions are hidden.`,
    };
  }

  if (completed.length === 0) {
    return empty;
  }

  const orderIds = completed.map((order) => order.order_id);
  const itemRows = await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds));

  const dishCounts = new Map<
    string,
    { dish_id: string; name: string; order_count: number; spiceTotal: number; spiceCount: number }
  >();
  const cuisineCounts = new Map<string, number>();
  const restaurantCounts = new Map<string, { restaurant_id: string; name: string; order_count: number }>();
  let spendTotal = 0;

  for (const order of completed) {
    spendTotal += order.total;
    const restaurantRows = await db
      .select({ cuisine: restaurants.cuisine, name: restaurants.name })
      .from(restaurants)
      .where(eq(restaurants.id, order.restaurant.id));
    const cuisine = restaurantRows[0]?.cuisine;
    if (cuisine) {
      cuisineCounts.set(cuisine, (cuisineCounts.get(cuisine) ?? 0) + 1);
    }
    const restaurant = restaurantCounts.get(order.restaurant.id) ?? {
      restaurant_id: order.restaurant.id,
      name: order.restaurant.name,
      order_count: 0,
    };
    restaurant.order_count += 1;
    restaurantCounts.set(order.restaurant.id, restaurant);
  }

  for (const item of itemRows) {
    const current = dishCounts.get(item.dishId) ?? {
      dish_id: item.dishId,
      name: item.dishName,
      order_count: 0,
      spiceTotal: 0,
      spiceCount: 0,
    };
    current.order_count += item.quantity;
    const dishRows = await db.select({ spiceLevel: dishes.spiceLevel }).from(dishes).where(eq(dishes.id, item.dishId));
    if (dishRows[0]) {
      current.spiceTotal += dishRows[0].spiceLevel;
      current.spiceCount += 1;
    }
    dishCounts.set(item.dishId, current);
  }

  const rankedDishes = [...dishCounts.values()].sort(
    (left, right) => right.order_count - left.order_count || left.dish_id.localeCompare(right.dish_id),
  );
  const suggestions: PreferenceMemorySuggestion[] = [];
  const unavailable: Array<{ dish_id: string; name: string; reason: string }> = [];

  for (const dish of rankedDishes) {
    const offer = await getDishOfferForUser(db, userId, dish.dish_id);
    const restaurantRows = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        cuisine: restaurants.cuisine,
        isOpen: restaurants.isOpen,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(dishes.id, dish.dish_id));
    const restaurant = restaurantRows[0];
    if (!offer || !restaurant) {
      unavailable.push({
        dish_id: dish.dish_id,
        name: dish.name,
        reason: "This previous dish is no longer eligible under the current diet or allergen profile.",
      });
      continue;
    }
    if (!restaurant.isOpen) {
      unavailable.push({
        dish_id: dish.dish_id,
        name: offer.name,
        reason: `${restaurant.name} is currently closed.`,
      });
      continue;
    }
    if (profile.budget !== null && offer.price > profile.budget) {
      unavailable.push({
        dish_id: dish.dish_id,
        name: offer.name,
        reason: `The current price ₹${offer.price} is above the saved budget of ₹${profile.budget}.`,
      });
      continue;
    }
    suggestions.push({
      dish_id: offer.id,
      name: offer.name,
      restaurant_id: offer.restaurant_id,
      restaurant_name: offer.restaurant_name,
      cuisine: restaurant.cuisine,
      price: offer.price,
      spice_level: offer.spice_level,
      rating: offer.rating,
      veg_type: offer.veg_type,
      jain_friendly: offer.jain_friendly,
      allergens: offer.allergens,
      delivery_eta_minutes: offer.delivery_eta_minutes,
      order_count: dish.order_count,
      explanation: `Ordered ${dish.order_count} time${dish.order_count === 1 ? "" : "s"} in delivered orders. Current price, diet, allergens, restaurant availability, and budget were rechecked. This is a suggestion only.`,
    });
  }

  const spiceSamples = rankedDishes.filter((dish) => dish.spiceCount > 0);
  const preferredSpice =
    spiceSamples.length === 0
      ? null
      : Math.round(
          spiceSamples.reduce((sum, dish) => sum + dish.spiceTotal / dish.spiceCount, 0) / spiceSamples.length,
        );

  return {
    enabled: true,
    cleared_at: clearedAt ? clearedAt.toISOString() : null,
    data_used: DATA_USED,
    completed_order_count: completed.length,
    frequent_dishes: rankedDishes.map((dish) => ({
      dish_id: dish.dish_id,
      name: dish.name,
      order_count: dish.order_count,
    })),
    preferred_cuisines: [...cuisineCounts.entries()]
      .map(([cuisine, order_count]) => ({ cuisine, order_count }))
      .sort((left, right) => right.order_count - left.order_count || left.cuisine.localeCompare(right.cuisine)),
    favorite_restaurants: [...restaurantCounts.values()].sort(
      (left, right) => right.order_count - left.order_count || left.restaurant_id.localeCompare(right.restaurant_id),
    ),
    typical_spend_rupees: completed.length > 0 ? Math.round((spendTotal / completed.length) * 100) / 100 : null,
    preferred_spice_level: preferredSpice,
    suggestions: suggestions.slice(0, 5),
    unavailable,
  };
}

export async function setPreferenceMemoryEnabled(db: Database, userId: string, enabled: boolean) {
  await loadMemorySettings(db, userId);
  await db
    .update(userPreferences)
    .set({ preferenceMemoryEnabled: enabled, updatedAt: new Date() })
    .where(eq(userPreferences.userId, userId));
  return getPreferenceMemory(db, userId);
}

export async function clearPreferenceMemory(db: Database, userId: string) {
  await loadMemorySettings(db, userId);
  await db
    .update(userPreferences)
    .set({ preferenceMemoryClearedAt: new Date(), updatedAt: new Date() })
    .where(eq(userPreferences.userId, userId));
  return getPreferenceMemory(db, userId);
}

export function formatPreferenceMemoryMessage(memory: PreferenceMemoryView): string {
  if (!memory.enabled) {
    return "Preference memory is opted out for this account. I will not use completed-order history until you turn it back on.";
  }
  if (memory.completed_order_count === 0) {
    return "I do not have any delivered orders for this account yet, so I cannot infer a usual meal. Tell me what you would like to eat.";
  }
  if (memory.suggestions.length === 0) {
    const reasons = memory.unavailable.map((item) => `${item.name}: ${item.reason}`).join(" ");
    return `Your completed orders do not currently yield an eligible suggestion. ${reasons} I did not relax diet, allergen, budget, or availability rules.`.trim();
  }
  const lines = memory.suggestions.map(
    (item) =>
      `- ${item.dish_id} ${item.name} from ${item.restaurant_name}: ₹${item.price}, ${item.veg_type}, spice ${item.spice_level}, allergens: ${item.allergens.join(", ") || "none listed"}, simulated ETA ${item.delivery_eta_minutes} min. ${item.explanation}`,
  );
  const cuisine = memory.preferred_cuisines[0];
  return [
    "These suggestions come from your delivered order history and were rechecked against the current catalogue and profile.",
    cuisine ? `A cuisine that appears in those orders is ${cuisine.cuisine}.` : null,
    ...lines,
    "I will not add or reorder anything until you choose an item, review a fresh preview, and approve it.",
    memory.data_used,
  ]
    .filter(Boolean)
    .join("\n");
}
