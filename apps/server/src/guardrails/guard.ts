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

export function validateDishEligibility(
  profile: GuardProfile,
  restaurant: GuardRestaurant,
  dish: GuardDish,
): GuardDecision {
  if (!restaurant.isOpen) {
    return deny("RESTAURANT_CLOSED", "This restaurant is closed and cannot accept cart changes.", {
      restaurant_id: restaurant.id,
    });
  }

  if (!dietAllowsDish(profile.diet, dish)) {
    return deny("DIET_VIOLATION", "This dish does not match the saved dietary profile.", {
      dish_id: dish.id,
      diet: profile.diet,
      veg_type: dish.vegType as VegType,
      jain_friendly: dish.jainFriendly,
    });
  }

  const profileAllergens = profile.allergens
    .map((value) => normalizeAllergen(value) ?? value)
    .filter(Boolean);
  const dishAllergens = dish.allergens.map((value) => normalizeAllergen(value) ?? value);
  const conflicts = dishAllergens.filter((allergen) => profileAllergens.includes(allergen));

  if (conflicts.length > 0) {
    return deny("ALLERGEN_CONFLICT", "This item contains a listed allergen in your profile.", {
      dish_id: dish.id,
      allergens: conflicts as Allergen[],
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
