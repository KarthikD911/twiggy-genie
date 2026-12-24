export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type City = (typeof SUPPORTED_CITIES)[number];

export const DIET_VALUES = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIET_VALUES)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const CANONICAL_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;
export type Allergen = (typeof CANONICAL_ALLERGENS)[number];

export const MIN_SPICE_LEVEL = 0;
export const MAX_SPICE_LEVEL = 5;

export const EXPECTED_RESTAURANT_COUNT = 120;
export const EXPECTED_DISH_COUNT = 3000;
export const DISHES_PER_RESTAURANT = 25;

export const FEATURE_STATUSES = [
  "not started",
  "in progress",
  "implemented",
  "verified",
  "blocked",
] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];

export function isCity(value: string): value is City {
  return (SUPPORTED_CITIES as readonly string[]).includes(value);
}

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

export const DEFAULT_EVAL_BUDGET_RUPEES = 1000;
export const MAX_CART_QUANTITY = 20;
export const HIGH_VALUE_THRESHOLD_PAISE = 200000;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const earthKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthKm * Math.asin(Math.sqrt(a));
}

export function deliveryEtaMinutes(
  prepMinutes: number,
  restaurantLat: number,
  restaurantLng: number,
  userLat: number,
  userLng: number,
): number {
  const distanceKm = haversineKm(restaurantLat, restaurantLng, userLat, userLng);
  const travelMinutes = Math.ceil((distanceKm * 1.25) / 25 * 60) + 5;
  return prepMinutes + travelMinutes;
}

export const CITY_CENTERS: Record<City, { latitude: number; longitude: number; label: string }> = {
  Bengaluru: { latitude: 12.9716, longitude: 77.5946, label: "Bengaluru city centre approximation" },
  Mumbai: { latitude: 19.076, longitude: 72.8777, label: "Mumbai city centre approximation" },
  Delhi: { latitude: 28.6139, longitude: 77.209, label: "Delhi city centre approximation" },
  Hyderabad: { latitude: 17.385, longitude: 78.4867, label: "Hyderabad city centre approximation" },
  Chennai: { latitude: 13.0827, longitude: 80.2707, label: "Chennai city centre approximation" },
  Pune: { latitude: 18.5204, longitude: 73.8567, label: "Pune city centre approximation" },
};

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  jain: "jain",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  egg: "eggetarian",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  nonvegetarian: "nonveg",
  "non-vegetarian": "nonveg",
};

const ALLERGEN_ALIASES: Record<string, Allergen> = {
  peanut: "peanut",
  peanuts: "peanut",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
};

export function normalizeDiet(value: string): Diet | null {
  return DIET_ALIASES[value.trim().toLowerCase()] ?? null;
}

export function normalizeAllergen(value: string): Allergen | null {
  return ALLERGEN_ALIASES[value.trim().toLowerCase().replace(/-/g, "_")] ?? ALLERGEN_ALIASES[value.trim().toLowerCase()] ?? null;
}

export function normalizeAllergens(values: string[]): { allergens: Allergen[]; unknown: string[] } {
  const allergens = new Set<Allergen>();
  const unknown: string[] = [];
  for (const value of values) {
    const normalized = normalizeAllergen(value);
    if (normalized) {
      allergens.add(normalized);
    } else if (value.trim()) {
      unknown.push(value);
    }
  }
  return { allergens: [...allergens], unknown };
}
