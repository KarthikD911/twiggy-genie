import { sql } from "drizzle-orm";
import { rupeesToPaise } from "@twiggy/shared";
import { createDatabase } from "./client.js";
import { loadCanonicalDataset, validateDataset } from "./dataset.js";
import { dishes, restaurants } from "./schema.js";

const BATCH_SIZE = 100;

export type SeedResult = {
  restaurantCount: number;
  dishCount: number;
};

function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}

export async function seedCatalogue(connectionString: string): Promise<SeedResult> {
  const validation = validateDataset();
  if (!validation.ok) {
    throw new Error(`Dataset validation failed:\n${validation.errors.join("\n")}`);
  }

  const { restaurants: restaurantRows, dishes: dishRows } = loadCanonicalDataset();
  const { client, db } = createDatabase(connectionString);

  try {
    await db.transaction(async (tx) => {
      for (const batch of chunk(restaurantRows, BATCH_SIZE)) {
        await tx
          .insert(restaurants)
          .values(
            batch.map((restaurant) => ({
              id: restaurant.id,
              name: restaurant.name,
              city: restaurant.city,
              cuisine: restaurant.cuisine,
              description: restaurant.description,
              lat: restaurant.lat,
              lng: restaurant.lng,
              rating: restaurant.rating,
              openHours: restaurant.open_hours,
              isOpen: restaurant.is_open,
              priceBand: restaurant.price_band,
            })),
          )
          .onConflictDoUpdate({
            target: restaurants.id,
            set: {
              name: sql`excluded.name`,
              city: sql`excluded.city`,
              cuisine: sql`excluded.cuisine`,
              description: sql`excluded.description`,
              lat: sql`excluded.lat`,
              lng: sql`excluded.lng`,
              rating: sql`excluded.rating`,
              openHours: sql`excluded.open_hours`,
              isOpen: sql`excluded.is_open`,
              priceBand: sql`excluded.price_band`,
            },
          });
      }

      for (const batch of chunk(dishRows, BATCH_SIZE)) {
        await tx
          .insert(dishes)
          .values(
            batch.map((dish) => ({
              id: dish.id,
              restaurantId: dish.restaurant_id,
              name: dish.name,
              vegType: dish.veg_type,
              jainFriendly: dish.jain_friendly,
              spiceLevel: dish.spice_level,
              allergens: dish.allergens,
              pricePaise: rupeesToPaise(dish.price),
              prepMinutes: dish.prep_minutes,
              rating: dish.rating,
            })),
          )
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: sql`excluded.restaurant_id`,
              name: sql`excluded.name`,
              vegType: sql`excluded.veg_type`,
              jainFriendly: sql`excluded.jain_friendly`,
              spiceLevel: sql`excluded.spice_level`,
              allergens: sql`excluded.allergens`,
              pricePaise: sql`excluded.price_paise`,
              prepMinutes: sql`excluded.prep_minutes`,
              rating: sql`excluded.rating`,
            },
          });
      }
    });

    const restaurantCount = await db.select({ count: sql<number>`count(*)` }).from(restaurants);
    const dishCount = await db.select({ count: sql<number>`count(*)` }).from(dishes);

    return {
      restaurantCount: Number(restaurantCount[0]?.count ?? 0),
      dishCount: Number(dishCount[0]?.count ?? 0),
    };
  } finally {
    await client.end({ timeout: 5 });
  }
}
