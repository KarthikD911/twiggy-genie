import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CANONICAL_ALLERGENS,
  DISHES_PER_RESTAURANT,
  EXPECTED_DISH_COUNT,
  EXPECTED_RESTAURANT_COUNT,
  MAX_SPICE_LEVEL,
  MIN_SPICE_LEVEL,
  SUPPORTED_CITIES,
  VEG_TYPES,
  isCity,
} from "@twiggy/shared";
import { parseCsv } from "./csv.js";
import { datasetDir } from "./paths.js";

export type RestaurantRecord = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

export type DishRecord = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

export type DatasetValidationResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  restaurantCount: number;
  dishCount: number;
  spiceLevelZeroCount: number;
};

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function asBoolean(value: string): boolean {
  if (value === "True" || value === "true") return true;
  if (value === "False" || value === "false") return false;
  throw new Error(`Invalid boolean value: ${value}`);
}

export function loadCanonicalDataset(dataDirectory = datasetDir()): {
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
} {
  const restaurantsPath = resolve(dataDirectory, "restaurants.json");
  const dishesPath = resolve(dataDirectory, "dishes.json");
  if (!existsSync(restaurantsPath) || !existsSync(dishesPath)) {
    throw new Error(
      "The catalogue dataset is missing. Place restaurants.json and dishes.json in data/ before validating or seeding.",
    );
  }
  const restaurants = readJson<RestaurantRecord[]>(restaurantsPath);
  const dishes = readJson<DishRecord[]>(dishesPath);
  return { restaurants, dishes };
}

export function validateDataset(dataDirectory = datasetDir()): DatasetValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { restaurants, dishes } = loadCanonicalDataset(dataDirectory);
  const restaurantCsvPath = resolve(dataDirectory, "restaurants.csv");
  const dishCsvPath = resolve(dataDirectory, "dishes.csv");
  if (!existsSync(restaurantCsvPath) || !existsSync(dishCsvPath)) {
    throw new Error(
      "The catalogue CSV files are missing. Place restaurants.csv and dishes.csv in data/ before validating.",
    );
  }
  const restaurantCsv = parseCsv(readFileSync(restaurantCsvPath, "utf8"));
  const dishCsv = parseCsv(readFileSync(dishCsvPath, "utf8"));

  if (restaurants.length !== EXPECTED_RESTAURANT_COUNT) {
    errors.push(`Expected ${EXPECTED_RESTAURANT_COUNT} restaurants, found ${restaurants.length}.`);
  }
  if (dishes.length !== EXPECTED_DISH_COUNT) {
    errors.push(`Expected ${EXPECTED_DISH_COUNT} dishes, found ${dishes.length}.`);
  }
  if (restaurantCsv.length !== restaurants.length) {
    errors.push("Restaurant JSON and CSV row counts do not match.");
  }
  if (dishCsv.length !== dishes.length) {
    errors.push("Dish JSON and CSV row counts do not match.");
  }

  const restaurantIds = new Set<string>();
  const dishesByRestaurant = new Map<string, number>();
  const allergenSet = new Set<string>(CANONICAL_ALLERGENS);
  const vegTypeSet = new Set<string>(VEG_TYPES);

  restaurants.forEach((restaurant, index) => {
    const expectedId = `R${String(index + 1).padStart(3, "0")}`;
    if (restaurant.id !== expectedId) {
      errors.push(`Restaurant at index ${index} has id ${restaurant.id}, expected ${expectedId}.`);
    }
    if (restaurantIds.has(restaurant.id)) {
      errors.push(`Duplicate restaurant id ${restaurant.id}.`);
    }
    restaurantIds.add(restaurant.id);

    if (!restaurant.name || !restaurant.cuisine || !restaurant.description || !restaurant.open_hours) {
      errors.push(`Restaurant ${restaurant.id} is missing a required text field.`);
    }
    if (!isCity(restaurant.city)) {
      errors.push(`Restaurant ${restaurant.id} has unsupported city ${restaurant.city}.`);
    }
    if (!Number.isFinite(restaurant.lat) || restaurant.lat < -90 || restaurant.lat > 90) {
      errors.push(`Restaurant ${restaurant.id} has invalid latitude.`);
    }
    if (!Number.isFinite(restaurant.lng) || restaurant.lng < -180 || restaurant.lng > 180) {
      errors.push(`Restaurant ${restaurant.id} has invalid longitude.`);
    }
    if (!Number.isFinite(restaurant.rating) || restaurant.rating < 0 || restaurant.rating > 5) {
      errors.push(`Restaurant ${restaurant.id} has invalid rating.`);
    }
    if (typeof restaurant.is_open !== "boolean") {
      errors.push(`Restaurant ${restaurant.id} has a non-boolean is_open value.`);
    }
    if (!Number.isInteger(restaurant.price_band) || restaurant.price_band < 1 || restaurant.price_band > 4) {
      errors.push(`Restaurant ${restaurant.id} has invalid price_band.`);
    }

    const csvRow = restaurantCsv[index];
    if (csvRow) {
      if (csvRow.id !== restaurant.id || csvRow.name !== restaurant.name || csvRow.city !== restaurant.city) {
        errors.push(`Restaurant ${restaurant.id} JSON/CSV identity mismatch.`);
      }
      if (csvRow.description !== restaurant.description) {
        errors.push(`Restaurant ${restaurant.id} JSON/CSV description mismatch.`);
      }
      try {
        if (asBoolean(csvRow.is_open ?? "") !== restaurant.is_open) {
          errors.push(`Restaurant ${restaurant.id} JSON/CSV is_open mismatch.`);
        }
      } catch {
        errors.push(`Restaurant ${restaurant.id} CSV is_open is invalid.`);
      }
    }
  });

  for (const city of SUPPORTED_CITIES) {
    const count = restaurants.filter((restaurant) => restaurant.city === city).length;
    if (count !== 20) {
      errors.push(`Expected 20 restaurants in ${city}, found ${count}.`);
    }
  }

  const dishIds = new Set<string>();
  let spiceLevelZeroCount = 0;

  dishes.forEach((dish, index) => {
    const expectedId = `D${String(index + 1).padStart(4, "0")}`;
    if (dish.id !== expectedId) {
      errors.push(`Dish at index ${index} has id ${dish.id}, expected ${expectedId}.`);
    }
    if (dishIds.has(dish.id)) {
      errors.push(`Duplicate dish id ${dish.id}.`);
    }
    dishIds.add(dish.id);

    if (!restaurantIds.has(dish.restaurant_id)) {
      errors.push(`Dish ${dish.id} references missing restaurant ${dish.restaurant_id}.`);
    }
    dishesByRestaurant.set(dish.restaurant_id, (dishesByRestaurant.get(dish.restaurant_id) ?? 0) + 1);

    if (!dish.name) {
      errors.push(`Dish ${dish.id} is missing a name.`);
    }
    if (!vegTypeSet.has(dish.veg_type)) {
      errors.push(`Dish ${dish.id} has unsupported veg_type ${dish.veg_type}.`);
    }
    if (typeof dish.jain_friendly !== "boolean") {
      errors.push(`Dish ${dish.id} has a non-boolean jain_friendly value.`);
    }
    if (dish.jain_friendly && dish.veg_type !== "veg") {
      errors.push(`Dish ${dish.id} is Jain-friendly but not vegetarian.`);
    }
    if (!Number.isInteger(dish.spice_level) || dish.spice_level < MIN_SPICE_LEVEL || dish.spice_level > MAX_SPICE_LEVEL) {
      errors.push(`Dish ${dish.id} has invalid spice_level ${dish.spice_level}.`);
    }
    if (dish.spice_level === 0) {
      spiceLevelZeroCount += 1;
    }
    if (!Array.isArray(dish.allergens)) {
      errors.push(`Dish ${dish.id} allergens must be a list.`);
    } else {
      for (const allergen of dish.allergens) {
        if (!allergenSet.has(allergen)) {
          errors.push(`Dish ${dish.id} has unknown allergen ${allergen}.`);
        }
      }
    }
    if (!Number.isInteger(dish.price) || dish.price <= 0) {
      errors.push(`Dish ${dish.id} has invalid price.`);
    }
    if (!Number.isInteger(dish.prep_minutes) || dish.prep_minutes <= 0) {
      errors.push(`Dish ${dish.id} has invalid prep_minutes.`);
    }
    if (!Number.isFinite(dish.rating) || dish.rating < 0 || dish.rating > 5) {
      errors.push(`Dish ${dish.id} has invalid rating.`);
    }

    const csvRow = dishCsv[index];
    if (csvRow) {
      const csvAllergens = csvRow.allergens ? csvRow.allergens.split(";").filter(Boolean) : [];
      if (csvRow.id !== dish.id || csvRow.restaurant_id !== dish.restaurant_id || csvRow.name !== dish.name) {
        errors.push(`Dish ${dish.id} JSON/CSV identity mismatch.`);
      }
      if (csvRow.veg_type !== dish.veg_type) {
        errors.push(`Dish ${dish.id} JSON/CSV veg_type mismatch.`);
      }
      try {
        if (asBoolean(csvRow.jain_friendly ?? "") !== dish.jain_friendly) {
          errors.push(`Dish ${dish.id} JSON/CSV jain_friendly mismatch.`);
        }
      } catch {
        errors.push(`Dish ${dish.id} CSV jain_friendly is invalid.`);
      }
      if (Number(csvRow.spice_level) !== dish.spice_level || Number(csvRow.price) !== dish.price) {
        errors.push(`Dish ${dish.id} JSON/CSV spice or price mismatch.`);
      }
      if (csvAllergens.join("|") !== dish.allergens.join("|")) {
        errors.push(`Dish ${dish.id} JSON/CSV allergen mismatch.`);
      }
    }
  });

  for (const restaurantId of restaurantIds) {
    const count = dishesByRestaurant.get(restaurantId) ?? 0;
    if (count !== DISHES_PER_RESTAURANT) {
      errors.push(`Restaurant ${restaurantId} has ${count} dishes, expected ${DISHES_PER_RESTAURANT}.`);
    }
  }

  if (spiceLevelZeroCount === 0) {
    warnings.push("No spice level 0 dishes were found. The seed must still accept spice level 0.");
  } else {
    warnings.push(`Accepted ${spiceLevelZeroCount} dishes with spice level 0.`);
  }

  if (!restaurantIds.has("R001")) {
    errors.push("Required restaurant id R001 is missing.");
  }
  if (!dishIds.has("D0001")) {
    errors.push("Required dish id D0001 is missing.");
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    restaurantCount: restaurants.length,
    dishCount: dishes.length,
    spiceLevelZeroCount,
  };
}
