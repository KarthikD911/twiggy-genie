import { and, asc, desc, eq, gte, ilike, inArray, lte } from "drizzle-orm";
import {
  haversineKm,
  paiseToRupees,
  rupeesToPaise,
  type Diet,
} from "@twiggy/shared";
import { dishDeliveryEtaMinutes, travelOnlyEtaMinutes } from "./eta.js";
import {
  addresses,
  carts,
  dishes,
  restaurants,
  userPreferences,
  type Database,
} from "@twiggy/database";
import { dietAllowsDish, type GuardDish, type GuardProfile } from "../guardrails/guard.js";
import { cartRequestConstraintsFromRow, effectiveGuardProfile } from "./cart-constraints.js";
import { AppError } from "../errors.js";
import { searchRestaurants } from "./restaurants.js";
import type { RestaurantSearchQuery } from "@twiggy/contracts";

async function loadUserContext(db: Database, userId: string) {
  const preferenceRows = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const addressRows = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
  const preferences = preferenceRows[0];
  const address = addressRows[0];
  if (!preferences || !address) {
    throw new AppError(404, "PROFILE_NOT_FOUND", "The authenticated profile could not be loaded.");
  }
  const profile: GuardProfile = {
    diet: preferences.diet as Diet,
    allergens: preferences.allergens,
    defaultBudgetPaise: preferences.defaultBudgetPaise,
  };
  const cart = (await db.select().from(carts).where(eq(carts.userId, userId)))[0];
  return { profile: effectiveGuardProfile(profile, cartRequestConstraintsFromRow(cart ?? {})), address, profileVersion: preferences.profileVersion };
}

function dishEligible(profile: GuardProfile, dish: GuardDish, extraAllergens: string[] = []): boolean {
  if (!dietAllowsDish(profile.diet, dish)) {
    return false;
  }
  const blocked = new Set([...profile.allergens, ...extraAllergens]);
  return !dish.allergens.some((allergen) => blocked.has(allergen));
}

function selectDishesForQuery<T extends { name: string }>(
  eligible: T[],
  restaurantName: string,
  query?: string,
): T[] {
  if (!query) return eligible;
  const needle = query.toLowerCase();
  const dishHits = eligible.filter((dish) => dish.name.toLowerCase().includes(needle));
  if (dishHits.length > 0) return dishHits;
  const restaurantQuery = needle.includes(" ") || needle.length >= 8 || /\d/.test(needle);
  if (restaurantQuery && restaurantName.toLowerCase().includes(needle)) return eligible;
  return [];
}

async function restaurantsMatchingDishQuery(
  db: Database,
  query: RestaurantSearchQuery,
) {
  if (!query.q) return [];
  const filters = [ilike(dishes.name, `%${query.q}%`)];
  if (query.city) filters.push(eq(restaurants.city, query.city));
  if (query.cuisine) filters.push(ilike(restaurants.cuisine, query.cuisine));
  if (query.min_rating !== undefined) filters.push(gte(restaurants.rating, query.min_rating));
  if (query.max_price_band !== undefined) filters.push(lte(restaurants.priceBand, query.max_price_band));
  if (query.is_open !== undefined) filters.push(eq(restaurants.isOpen, query.is_open));

  const rows = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
      lat: restaurants.lat,
      lng: restaurants.lng,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(and(...filters))
    .orderBy(asc(restaurants.id));

  const unique = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    unique.set(row.id, row);
  }
  return [...unique.values()].map((row) => ({
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    rating: row.rating,
    open_hours: row.openHours,
    is_open: row.isOpen,
    price_band: row.priceBand,
    lat: row.lat,
    lng: row.lng,
  }));
}

export async function getDishOfferForUser(db: Database, userId: string, dishId: string) {
  const { profile, address } = await loadUserContext(db, userId);
  const rows = await db
    .select({
      id: dishes.id,
      name: dishes.name,
      pricePaise: dishes.pricePaise,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      spiceLevel: dishes.spiceLevel,
      rating: dishes.rating,
      prepMinutes: dishes.prepMinutes,
      restaurantId: restaurants.id,
      restaurantName: restaurants.name,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(dishes.id, dishId));
  const dish = rows[0];
  if (!dish) return null;
  if (
    !dishEligible(profile, {
      id: dish.id,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens,
      pricePaise: dish.pricePaise,
    })
  ) {
    return null;
  }
  return {
    id: dish.id,
    name: dish.name,
    price: paiseToRupees(dish.pricePaise),
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    allergens: dish.allergens,
    spice_level: dish.spiceLevel,
    rating: dish.rating,
    restaurant_id: dish.restaurantId,
    restaurant_name: dish.restaurantName,
    delivery_eta_minutes: dishDeliveryEtaMinutes(
      dish.prepMinutes,
      { latitude: dish.restaurantLat, longitude: dish.restaurantLng },
      { latitude: address.latitude, longitude: address.longitude },
    ),
    address_text: address.addressText,
    city: address.city,
  };
}

export async function getMenu(
  db: Database,
  userId: string,
  restaurantId: string,
  filters: {
    q?: string;
    max_price?: number;
    min_spice_level?: number;
    max_spice_level?: number;
    max_eta_minutes?: number;
    exclude_allergens?: string[];
    diet?: string;
    limit?: number;
    offset?: number;
  } = {},
) {
  const restaurantRows = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  const restaurant = restaurantRows[0];
  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", "No restaurant exists with that ID.");
  }

  const { profile, address } = await loadUserContext(db, userId);
  const restaurantPoint = { latitude: restaurant.lat, longitude: restaurant.lng };
  const userPoint = { latitude: address.latitude, longitude: address.longitude };
  const travelEta = travelOnlyEtaMinutes(restaurantPoint, userPoint);
  if (filters.max_eta_minutes !== undefined && travelEta > filters.max_eta_minutes) {
    throw new AppError(409, "ETA_CONSTRAINT_UNMET", "This restaurant cannot meet the requested delivery time.", {
      delivery_eta_minutes: travelEta,
      max_eta_minutes: filters.max_eta_minutes,
    });
  }

  const dishFilters = [eq(dishes.restaurantId, restaurantId)];
  if (filters.q) dishFilters.push(ilike(dishes.name, `%${filters.q}%`));
  if (filters.max_price !== undefined) dishFilters.push(lte(dishes.pricePaise, rupeesToPaise(filters.max_price)));
  if (filters.min_spice_level !== undefined) dishFilters.push(gte(dishes.spiceLevel, filters.min_spice_level));
  if (filters.max_spice_level !== undefined) dishFilters.push(lte(dishes.spiceLevel, filters.max_spice_level));

  const rows = await db
    .select()
    .from(dishes)
    .where(and(...dishFilters))
    .orderBy(filters.min_spice_level !== undefined ? desc(dishes.spiceLevel) : asc(dishes.id), asc(dishes.id));

  const eligible = rows.filter((dish) => {
    if (filters.diet && ["veg", "jain", "eggetarian", "nonveg"].includes(filters.diet) &&
        !dietAllowsDish(filters.diet as Diet, { id: dish.id, vegType: dish.vegType, jainFriendly: dish.jainFriendly, allergens: dish.allergens, pricePaise: dish.pricePaise })) return false;
    if (
      !dishEligible(
        profile,
        {
          id: dish.id,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens,
          pricePaise: dish.pricePaise,
        },
        filters.exclude_allergens ?? [],
      )
    ) {
      return false;
    }
    if (filters.max_eta_minutes === undefined) return true;
    return dishDeliveryEtaMinutes(dish.prepMinutes, restaurantPoint, userPoint) <= filters.max_eta_minutes;
  });

  const limit = filters.limit ?? 25;
  const offset = filters.offset ?? 0;
  const page = eligible.slice(offset, offset + limit);
  const pageEtas = page.map((dish) => dishDeliveryEtaMinutes(dish.prepMinutes, restaurantPoint, userPoint));

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      is_open: restaurant.isOpen,
      open_hours: restaurant.openHours,
    },
    slowest_page_dish_eta_minutes: pageEtas.length === 0 ? travelEta : Math.max(...pageEtas),
    eta_scope:
      "slowest dish on this menu page. Quote each dish.delivery_eta_minutes for a named dish. These ETAs are simulated.",
    eta_simulated: true,
    dishes: page.map((dish) => ({
      id: dish.id,
      name: dish.name,
      price: paiseToRupees(dish.pricePaise),
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      allergens: dish.allergens,
      spice_level: dish.spiceLevel,
      prep_minutes: dish.prepMinutes,
      delivery_eta_minutes: dishDeliveryEtaMinutes(dish.prepMinutes, restaurantPoint, userPoint),
      rating: dish.rating,
    })),
    total: eligible.length,
    limit,
    offset,
    empty_reason:
      eligible.length === 0
        ? "No dishes matched the saved profile restrictions and requested filters."
        : null,
  };
}

export async function searchRestaurantsForUser(
  db: Database,
  userId: string,
  query: RestaurantSearchQuery & {
    diet?: string;
    exclude_allergens?: string[];
    max_price?: number;
    budget?: number;
    max_eta_minutes?: number;
    min_spice_level?: number;
    max_spice_level?: number;
    quantity?: number;
  },
) {
  const { profile, address } = await loadUserContext(db, userId);
  const city = query.city ?? (address.city as RestaurantSearchQuery["city"]);
  const searchLimit = query.limit ?? 20;
  const searchOffset = query.offset ?? 0;
  const openOnly = query.is_open ?? true;
  const dishConstrained =
    Boolean(query.q) || Boolean(query.diet) ||
    query.min_spice_level !== undefined ||
    query.max_spice_level !== undefined ||
    query.max_price !== undefined ||
    query.budget !== undefined ||
    query.max_eta_minutes !== undefined;
  const named = await searchRestaurants(db, {
    q: query.q,
    city,
    cuisine: query.cuisine,
    min_rating: query.min_rating,
    max_price_band: query.max_price_band,
    is_open: openOnly,
    limit: dishConstrained ? 50 : searchLimit,
    offset: dishConstrained ? 0 : searchOffset,
  });
  const dishNamed = query.q
    ? await restaurantsMatchingDishQuery(db, {
        q: query.q,
        city,
        cuisine: query.cuisine,
        min_rating: query.min_rating,
        max_price_band: query.max_price_band,
        is_open: openOnly,
        limit: 50,
        offset: 0,
      })
    : [];
  const merged = new Map<string, (typeof named.restaurants)[number]>();
  for (const restaurant of [...named.restaurants, ...dishNamed]) {
    merged.set(restaurant.id, restaurant);
  }
  const restaurantRows = [...merged.values()].sort((left, right) => left.id.localeCompare(right.id));
  const pagedRestaurants = restaurantRows;

  const quantity = query.quantity ?? 1;
  const budgetPaise =
    query.budget !== undefined
      ? Math.min(rupeesToPaise(query.budget), profile.defaultBudgetPaise ?? Number.POSITIVE_INFINITY)
      : profile.defaultBudgetPaise;

  // Fetch the eligible restaurants' menus together, avoiding a sequential
  // round-trip for every restaurant on a remote database.
  const allDishRows = pagedRestaurants.length
    ? await db.select().from(dishes).where(inArray(dishes.restaurantId, pagedRestaurants.map((row) => row.id))).orderBy(asc(dishes.id))
    : [];
  const dishesByRestaurant = new Map<string, typeof allDishRows>();
  for (const dish of allDishRows) {
    const group = dishesByRestaurant.get(dish.restaurantId) ?? [];
    group.push(dish);
    dishesByRestaurant.set(dish.restaurantId, group);
  }
  const restaurantsWithDishes = [];
  for (const restaurant of pagedRestaurants) {
    const restaurantPoint = { latitude: restaurant.lat, longitude: restaurant.lng };
    const userPoint = { latitude: address.latitude, longitude: address.longitude };
    const eta = travelOnlyEtaMinutes(restaurantPoint, userPoint);
    if (query.max_eta_minutes !== undefined && eta > query.max_eta_minutes) {
      continue;
    }
    const dishRows = dishesByRestaurant.get(restaurant.id) ?? [];
    const eligible = selectDishesForQuery(
      dishRows.filter((dish) => {
        const guardDish = {
          id: dish.id,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens,
          pricePaise: dish.pricePaise,
        };
        if (!dishEligible(profile, guardDish, query.exclude_allergens ?? [])) return false;
        if (query.diet && ["veg", "jain", "eggetarian", "nonveg"].includes(query.diet) &&
            !dietAllowsDish(query.diet as Diet, guardDish)) return false;
        if (query.max_price !== undefined && dish.pricePaise > rupeesToPaise(query.max_price)) return false;
        if (query.min_spice_level !== undefined && dish.spiceLevel < query.min_spice_level) return false;
        if (query.max_spice_level !== undefined && dish.spiceLevel > query.max_spice_level) return false;
        if (budgetPaise !== null && dish.pricePaise * quantity > budgetPaise) return false;
        if (
          query.max_eta_minutes !== undefined &&
          dishDeliveryEtaMinutes(dish.prepMinutes, restaurantPoint, userPoint) > query.max_eta_minutes
        ) {
          return false;
        }
        return true;
      }),
      restaurant.name,
      query.q,
    );
    if (dishConstrained && eligible.length === 0) {
      continue;
    }
    const rankedDishes =
      query.min_spice_level !== undefined
        ? [...eligible].sort((left, right) => right.spiceLevel - left.spiceLevel || left.id.localeCompare(right.id))
        : eligible;

    const dishEtas = rankedDishes.map((dish) => dishDeliveryEtaMinutes(dish.prepMinutes, restaurantPoint, userPoint));
    restaurantsWithDishes.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      is_open: restaurant.is_open,
      ordering_available: restaurant.is_open,
      availability_note: restaurant.is_open
        ? "This restaurant is open for simulated ordering."
        : "This restaurant is closed. It is listed only because closed-restaurant discovery was requested, and it cannot be treated as an ordering choice.",
      distance_km: Number(haversineKm(restaurant.lat, restaurant.lng, address.latitude, address.longitude).toFixed(2)),
      fastest_eligible_dish_eta_minutes: dishEtas.length === 0 ? eta : Math.min(...dishEtas),
      eta_scope:
        "fastest eligible dish at this restaurant. Quote each dish.delivery_eta_minutes for a named dish. These ETAs are simulated.",
      eta_simulated: true,
      dishes: rankedDishes.slice(0, 3).map((dish) => ({
        id: dish.id,
        name: dish.name,
        price: paiseToRupees(dish.pricePaise),
        rating: dish.rating,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        allergens: dish.allergens,
        spice_level: dish.spiceLevel,
        prep_minutes: dish.prepMinutes,
        delivery_eta_minutes: dishDeliveryEtaMinutes(dish.prepMinutes, restaurantPoint, userPoint),
      })),
    });
  }

  const pagedMatches = dishConstrained
    ? restaurantsWithDishes.slice(searchOffset, searchOffset + searchLimit)
    : restaurantsWithDishes;

  return {
    restaurants: pagedMatches,
    total: dishConstrained ? restaurantsWithDishes.length : named.total,
    limit: searchLimit,
    offset: searchOffset,
  };
}

/** Discover ranks every eligible dish in the user's city, not the first page of restaurants. */
export async function getSmartBasketCatalogue(db: Database, userId: string, filters: {
  cuisine?: string; max_price?: number; budget?: number; max_eta_minutes?: number;
  min_spice_level?: number; max_spice_level?: number; quantity?: number;
}) {
  const { profile, address } = await loadUserContext(db, userId);
  const budgetPaise = filters.budget === undefined ? profile.defaultBudgetPaise
    : Math.min(rupeesToPaise(filters.budget), profile.defaultBudgetPaise ?? Infinity);
  const conditions = [eq(restaurants.city, address.city), eq(restaurants.isOpen, true)];
  if (filters.cuisine) conditions.push(ilike(restaurants.cuisine, filters.cuisine));
  const rows = await db.select({ dish: dishes, restaurant: restaurants })
    .from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(and(...conditions)).orderBy(asc(dishes.id));
  const candidates = rows.flatMap(({ dish, restaurant }) => {
    if (!dishEligible(profile, dish)) return [];
    if (budgetPaise !== null && dish.pricePaise * (filters.quantity ?? 1) > budgetPaise) return [];
    if (filters.max_price !== undefined && dish.pricePaise > rupeesToPaise(filters.max_price)) return [];
    if (filters.min_spice_level !== undefined && dish.spiceLevel < filters.min_spice_level) return [];
    if (filters.max_spice_level !== undefined && dish.spiceLevel > filters.max_spice_level) return [];
    const eta = dishDeliveryEtaMinutes(dish.prepMinutes,
      { latitude: restaurant.lat, longitude: restaurant.lng },
      { latitude: address.latitude, longitude: address.longitude });
    if (filters.max_eta_minutes !== undefined && eta > filters.max_eta_minutes) return [];
    return [{
      dish_id: dish.id, name: dish.name, restaurant_id: restaurant.id, restaurant_name: restaurant.name,
      cuisine: restaurant.cuisine, price: paiseToRupees(dish.pricePaise), rating: dish.rating,
      restaurant_rating: restaurant.rating, spice_level: dish.spiceLevel, veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly, allergens: dish.allergens, delivery_eta_minutes: eta,
      is_open: true,
    }];
  });
  return { candidates, city: address.city, diet: profile.diet, allergens: profile.allergens,
    budget: budgetPaise === null ? null : paiseToRupees(budgetPaise) };
}
