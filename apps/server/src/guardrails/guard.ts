import {
  MAX_CART_QUANTITY,
  normalizeAllergen,
  type Allergen,
  type Diet,
  type VegType,
} from "@twiggy/shared";

export type GuardDecision = {
  allowed: boolean;
  code: string;
  message: string;
  details?: Record<string, unknown>;
};

export type GuardProfile = {
  diet: Diet;
  allergens: string[];
  defaultBudgetPaise: number | null;
};

export type AllergenSources = {
  savedAllergens: string[];
  requestAllergens: string[];
  savedDiet?: Diet;
  requestDiet?: string | null;
};

export type GuardDish = {
  id: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  pricePaise: number;
};

export type GuardRestaurant = {
  id: string;
  isOpen: boolean;
};

export function allow(message = "Allowed"): GuardDecision {
  return { allowed: true, code: "OK", message };
}

export function deny(code: string, message: string, details?: Record<string, unknown>): GuardDecision {
  return { allowed: false, code, message, details };
}

export function validateQuantity(quantity: number): GuardDecision {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_CART_QUANTITY) {
    return deny("INVALID_QUANTITY", `Quantity must be a whole number from 1 to ${MAX_CART_QUANTITY}.`, {
      quantity,
    });
  }
  return allow();
}

export function dietAllowsDish(diet: Diet, dish: GuardDish): boolean {
  if (diet === "nonveg") return true;
  if (diet === "eggetarian") return dish.vegType === "veg" || dish.vegType === "egg";
  if (diet === "jain") return dish.vegType === "veg" && dish.jainFriendly;
  return dish.vegType === "veg";
}

function normalizedAllergens(values: string[]): string[] {
  return values.map((value) => normalizeAllergen(value) ?? value).filter(Boolean);
}

export function allergenConflictMessage(savedConflicts: string[], requestConflicts: string[]): string {
  if (savedConflicts.length > 0 && requestConflicts.length > 0) {
    return "This item contains an allergen that is both saved on this profile and excluded by the active chat restriction.";
  }
  if (requestConflicts.length > 0) {
    return "This item contains an allergen excluded by the active chat restriction.";
  }
  return "This item contains a listed allergen saved on this profile.";
}

export function validateDishEligibility(
  profile: GuardProfile,
  restaurant: GuardRestaurant,
  dish: GuardDish,
  sources?: AllergenSources,
): GuardDecision {
  if (!restaurant.isOpen) {
    return deny("RESTAURANT_CLOSED", "This restaurant is closed and cannot accept cart changes.", {
      restaurant_id: restaurant.id,
    });
  }

  if (!dietAllowsDish(profile.diet, dish)) {
    const requestOnly = sources?.savedDiet && dietAllowsDish(sources.savedDiet, dish);
    return deny("DIET_VIOLATION", requestOnly
      ? `This dish does not match the active ${profile.diet} chat dietary restriction.`
      : "This dish does not match the saved dietary profile.", {
      dish_id: dish.id,
      diet: profile.diet,
      veg_type: dish.vegType as VegType,
      jain_friendly: dish.jainFriendly,
    });
  }

  const savedAllergens = normalizedAllergens(sources?.savedAllergens ?? profile.allergens);
  const requestAllergens = normalizedAllergens(sources?.requestAllergens ?? []);
  const dishAllergens = dish.allergens.map((value) => normalizeAllergen(value) ?? value);
  const savedConflicts = dishAllergens.filter((allergen) => savedAllergens.includes(allergen));
  const requestConflicts = dishAllergens.filter((allergen) => requestAllergens.includes(allergen));
  const conflicts = [...new Set([...savedConflicts, ...requestConflicts])];

  if (conflicts.length > 0) {
    return deny("ALLERGEN_CONFLICT", allergenConflictMessage(savedConflicts, requestConflicts), {
      dish_id: dish.id,
      allergens: conflicts as Allergen[],
      saved_allergens: savedConflicts as Allergen[],
      request_allergens: requestConflicts as Allergen[],
    });
  }

  return allow("No conflicting allergens are listed in the provided menu data.");
}

export function validateCartBudget(totalPaise: number, budgetPaise: number | null): GuardDecision {
  if (budgetPaise !== null && totalPaise > budgetPaise) {
    return deny("BUDGET_EXCEEDED", "The cart total is above the saved default budget.", {
      total_paise: totalPaise,
      budget_paise: budgetPaise,
    });
  }
  return allow();
}

export function validateSameRestaurant(
  cartRestaurantId: string | null,
  dishRestaurantId: string,
): GuardDecision {
  if (cartRestaurantId && cartRestaurantId !== dishRestaurantId) {
    return deny(
      "CART_RESTAURANT_MISMATCH",
      "This cart already has items from another restaurant. Remove those items first.",
      {
        cart_restaurant_id: cartRestaurantId,
        dish_restaurant_id: dishRestaurantId,
      },
    );
  }
  return allow();
}
