import { and, asc, eq, gte, ilike, lte, sql } from "drizzle-orm";
import type { RestaurantSearchQuery, RestaurantSearchResponse } from "@twiggy/contracts";
import { restaurants, type Database } from "@twiggy/database";

export async function searchRestaurants(
  db: Database,
  query: RestaurantSearchQuery,
): Promise<RestaurantSearchResponse> {
  const filters = [];

  if (query.q) {
    filters.push(ilike(restaurants.name, `%${query.q}%`));
  }
  if (query.city) {
    filters.push(eq(restaurants.city, query.city));
  }
  if (query.cuisine) {
    filters.push(ilike(restaurants.cuisine, query.cuisine));
  }
  if (query.min_rating !== undefined) {
    filters.push(gte(restaurants.rating, query.min_rating));
  }
  if (query.max_price_band !== undefined) {
    filters.push(lte(restaurants.priceBand, query.max_price_band));
  }
  if (query.is_open !== undefined) {
    filters.push(eq(restaurants.isOpen, query.is_open));
  }

  const whereClause = filters.length > 0 ? and(...filters) : undefined;

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(restaurants)
    .where(whereClause);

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
    .from(restaurants)
    .where(whereClause)
    .orderBy(asc(restaurants.id))
    .limit(query.limit)
    .offset(query.offset);

  return {
    restaurants: rows.map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      rating: row.rating,
      open_hours: row.openHours,
      is_open: row.isOpen,
      ordering_available: row.isOpen,
      availability_note: row.isOpen
        ? "This restaurant is open for simulated ordering."
        : "This restaurant is closed. It is listed only because closed-restaurant discovery was requested, and it cannot be treated as an ordering choice.",
      price_band: row.priceBand,
      lat: row.lat,
      lng: row.lng,
    })),
    total: Number(totalRows[0]?.count ?? 0),
    limit: query.limit,
    offset: query.offset,
  };
}
