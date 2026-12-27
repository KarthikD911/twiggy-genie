import { and, eq } from "drizzle-orm";
import { paiseToRupees } from "@twiggy/shared";
import {
  addresses,
  cartItems,
  carts,
  dishes,
  restaurants,
  userPreferences,
  type Database,
} from "@twiggy/database";
import { cartDeliveryEtaMinutes } from "./eta.js";
import { createId } from "../auth/crypto.js";
import { invalidateUserConfirmations } from "./confirmations.js";
import { cartRequestConstraintsFromRow, effectiveGuardProfile } from "./cart-constraints.js";
import { AppError } from "../errors.js";
import {
  validateCartBudget,
  validateDishEligibility,
  validateQuantity,
  validateSameRestaurant,
  type GuardProfile,
} from "../guardrails/guard.js";
import type { Diet } from "@twiggy/shared";

async function loadProfile(db: Database, userId: string): Promise<GuardProfile> {
  const rows = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const profile = rows[0];
  if (!profile) {
    throw new AppError(404, "PROFILE_NOT_FOUND", "The authenticated profile could not be loaded.");
  }
  return {
    diet: profile.diet as Diet,
    allergens: profile.allergens,
    defaultBudgetPaise: profile.defaultBudgetPaise,
  };
}

async function loadEffectiveProfile(db: Database, userId: string) {
  const saved = await loadProfile(db, userId);
  const cart = await getOrCreateCart(db, userId);
  const request = cartRequestConstraintsFromRow(cart);
  return {
    saved,
    request,
    effective: effectiveGuardProfile(saved, request),
  };
}

function budgetFailure(totalPaise: number, saved: GuardProfile, requestBudgetPaise: number | null) {
  const requestLimit = requestBudgetPaise;
  if (requestLimit !== null && totalPaise > requestLimit && (saved.defaultBudgetPaise === null || requestLimit <= saved.defaultBudgetPaise)) {
    throw new AppError(409, "BUDGET_EXCEEDED", "The cart total is above the active request budget.", {
      total_paise: totalPaise,
      budget_paise: requestLimit,
      request_budget_paise: requestLimit,
      saved_budget_paise: saved.defaultBudgetPaise,
    });
  }
}

async function getOrCreateCart(db: Database, userId: string) {
  const existing = await db.select().from(carts).where(eq(carts.userId, userId));
  if (existing[0]) {
    return existing[0];
  }
  const created = {
    id: createId("cart"),
    userId,
    status: "active",
    version: 1,
  };
  await db.insert(carts).values(created);
  const rows = await db.select().from(carts).where(eq(carts.userId, userId));
  return rows[0]!;
}

async function loadCartView(db: Database, userId: string) {
  const cart = await getOrCreateCart(db, userId);
  const { saved, request, effective: profile } = await loadEffectiveProfile(db, userId);
  const items = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      pricePaise: dishes.pricePaise,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      restaurantId: dishes.restaurantId,
      restaurantName: restaurants.name,
      restaurantOpen: restaurants.isOpen,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
      prepMinutes: dishes.prepMinutes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(cartItems.cartId, cart.id));

  const addressRows = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
  const address = addressRows[0];
  const subtotalPaise = items.reduce((sum, item) => sum + item.pricePaise * item.quantity, 0);
  const budgetCheck = validateCartBudget(subtotalPaise, profile.defaultBudgetPaise);
  const first = items[0];

  return {
    cart_id: cart.id,
    version: cart.version,
    restaurant: first
      ? { id: first.restaurantId, name: first.restaurantName, is_open: first.restaurantOpen }
      : null,
    items: items.map((item) => ({
      id: item.id,
      dish_id: item.dishId,
      name: item.name,
      quantity: item.quantity,
      unit_price: paiseToRupees(item.pricePaise),
      line_total: paiseToRupees(item.pricePaise * item.quantity),
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      allergens: item.allergens,
    })),
    subtotal: paiseToRupees(subtotalPaise),
    fees: 0,
    total: paiseToRupees(subtotalPaise),
    budget: saved.defaultBudgetPaise === null ? null : paiseToRupees(saved.defaultBudgetPaise),
    request_budget: request.requestBudgetPaise === null ? null : paiseToRupees(request.requestBudgetPaise),
    effective_budget: profile.defaultBudgetPaise === null ? null : paiseToRupees(profile.defaultBudgetPaise),
    request_exclude_allergens: request.requestExcludeAllergens,
    request_diet: request.requestDiet,
    effective_diet: profile.diet,
    budget_ok: budgetCheck.allowed,
    delivery_eta_minutes:
      first && address
        ? cartDeliveryEtaMinutes(
            items.map((item) => item.prepMinutes),
            { latitude: first.restaurantLat, longitude: first.restaurantLng },
            { latitude: address.latitude, longitude: address.longitude },
          )
        : null,
  };
}

async function bumpCartVersion(db: Database, cartId: string, version: number) {
  await db
    .update(carts)
    .set({ version: version + 1, updatedAt: new Date() })
    .where(eq(carts.id, cartId));
}

export async function viewCart(db: Database, userId: string) {
  return loadCartView(db, userId);
}

export async function addCartItem(db: Database, userId: string, dishId: string, quantity: number) {
  const quantityCheck = validateQuantity(quantity);
  if (!quantityCheck.allowed) {
    throw new AppError(400, quantityCheck.code, quantityCheck.message, quantityCheck.details);
  }

  const dishRows = await db.select().from(dishes).where(eq(dishes.id, dishId));
  const dish = dishRows[0];
  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", "No dish exists with that ID.");
  }
  const restaurantRows = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));
  const restaurant = restaurantRows[0];
  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", "The dish restaurant could not be loaded.");
  }

  const { saved, request, effective: profile } = await loadEffectiveProfile(db, userId);
  const eligibility = validateDishEligibility(profile, restaurant, dish, {
    savedAllergens: saved.allergens,
    requestAllergens: request.requestExcludeAllergens,
    savedDiet: saved.diet,
    requestDiet: request.requestDiet,
  });
  if (!eligibility.allowed) {
    throw new AppError(409, eligibility.code, eligibility.message, eligibility.details);
  }

  const cart = await getOrCreateCart(db, userId);
  const currentItems = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      restaurantId: dishes.restaurantId,
      pricePaise: dishes.pricePaise,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id));

  const restaurantCheck = validateSameRestaurant(currentItems[0]?.restaurantId ?? null, dish.restaurantId);
  if (!restaurantCheck.allowed) {
    throw new AppError(409, restaurantCheck.code, restaurantCheck.message, restaurantCheck.details);
  }

  const existing = currentItems.find((item) => item.dishId === dishId);
  const nextQuantity = (existing?.quantity ?? 0) + quantity;
  const nextQuantityCheck = validateQuantity(nextQuantity);
  if (!nextQuantityCheck.allowed) {
    throw new AppError(400, nextQuantityCheck.code, nextQuantityCheck.message, nextQuantityCheck.details);
  }

  const nextTotal =
    currentItems.reduce((sum, item) => sum + item.pricePaise * item.quantity, 0) + dish.pricePaise * quantity;
  budgetFailure(nextTotal, saved, request.requestBudgetPaise);
  const budgetCheck = validateCartBudget(nextTotal, profile.defaultBudgetPaise);
  if (!budgetCheck.allowed) {
    throw new AppError(409, budgetCheck.code, budgetCheck.message, budgetCheck.details);
  }

  if (existing) {
    await db.update(cartItems).set({ quantity: nextQuantity }).where(eq(cartItems.id, existing.id));
  } else {
    await db.insert(cartItems).values({
      id: createId("item"),
      cartId: cart.id,
      dishId,
      quantity,
    });
  }
  await bumpCartVersion(db, cart.id, cart.version);
  await invalidateUserConfirmations(db, userId);
  return loadCartView(db, userId);
}

export async function updateCartItem(db: Database, userId: string, itemId: string, quantity: number) {
  const quantityCheck = validateQuantity(quantity);
  if (!quantityCheck.allowed) {
    throw new AppError(400, quantityCheck.code, quantityCheck.message, quantityCheck.details);
  }

  const cart = await getOrCreateCart(db, userId);
  const itemRows = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      cartId: cartItems.cartId,
    })
    .from(cartItems)
    .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));
  const item = itemRows[0];
  if (!item) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", "That cart item was not found in your cart.");
  }

  const dishRows = await db.select().from(dishes).where(eq(dishes.id, item.dishId));
  const dish = dishRows[0];
  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", "No dish exists with that ID.");
  }
  const restaurantRows = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));
  const restaurant = restaurantRows[0];
  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", "The dish restaurant could not be loaded.");
  }

  const { saved, request, effective: profile } = await loadEffectiveProfile(db, userId);
  const eligibility = validateDishEligibility(profile, restaurant, dish, {
    savedAllergens: saved.allergens,
    requestAllergens: request.requestExcludeAllergens,
    savedDiet: saved.diet,
    requestDiet: request.requestDiet,
  });
  if (!eligibility.allowed) {
    throw new AppError(409, eligibility.code, eligibility.message, eligibility.details);
  }

  const currentItems = await db
    .select({
      id: cartItems.id,
      quantity: cartItems.quantity,
      pricePaise: dishes.pricePaise,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id));

  const nextTotal = currentItems.reduce((sum, current) => {
    const lineQuantity = current.id === itemId ? quantity : current.quantity;
    return sum + current.pricePaise * lineQuantity;
  }, 0);
  budgetFailure(nextTotal, saved, request.requestBudgetPaise);
  const budgetCheck = validateCartBudget(nextTotal, profile.defaultBudgetPaise);
  if (!budgetCheck.allowed) {
    throw new AppError(409, budgetCheck.code, budgetCheck.message, budgetCheck.details);
  }

  await db.update(cartItems).set({ quantity }).where(eq(cartItems.id, itemId));
  await bumpCartVersion(db, cart.id, cart.version);
  await invalidateUserConfirmations(db, userId);
  return loadCartView(db, userId);
}

export async function removeCartItem(db: Database, userId: string, itemId: string) {
  const cart = await getOrCreateCart(db, userId);
  const itemRows = await db
    .select({ id: cartItems.id })
    .from(cartItems)
    .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));
  if (!itemRows[0]) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", "That cart item was not found in your cart.");
  }
  await db.delete(cartItems).where(eq(cartItems.id, itemId));
  await bumpCartVersion(db, cart.id, cart.version);
  await invalidateUserConfirmations(db, userId);
  return loadCartView(db, userId);
}

export async function replaceCartItem(
  db: Database,
  userId: string,
  itemId: string,
  dishId: string,
  quantity: number,
  expectedCartVersion?: number,
) {
  const quantityCheck = validateQuantity(quantity);
  if (!quantityCheck.allowed) {
    throw new AppError(400, quantityCheck.code, quantityCheck.message, quantityCheck.details);
  }

  const cart = await getOrCreateCart(db, userId);
  if (expectedCartVersion !== undefined && cart.version !== expectedCartVersion) {
    throw new AppError(409, "CART_VERSION_MISMATCH", "Your cart changed. Review it before switching restaurants.");
  }
  const itemRows = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
    })
    .from(cartItems)
    .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));
  const item = itemRows[0];
  if (!item) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", "That cart item was not found in your cart.");
  }

  const dishRows = await db.select().from(dishes).where(eq(dishes.id, dishId));
  const dish = dishRows[0];
  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", "No dish exists with that ID.");
  }
  const restaurantRows = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));
  const restaurant = restaurantRows[0];
  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", "The dish restaurant could not be loaded.");
  }

  const { saved, request, effective: profile } = await loadEffectiveProfile(db, userId);
  const eligibility = validateDishEligibility(profile, restaurant, dish, {
    savedAllergens: saved.allergens,
    requestAllergens: request.requestExcludeAllergens,
    savedDiet: saved.diet,
    requestDiet: request.requestDiet,
  });
  if (!eligibility.allowed) {
    throw new AppError(409, eligibility.code, eligibility.message, eligibility.details);
  }

  const currentItems = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      restaurantId: dishes.restaurantId,
      pricePaise: dishes.pricePaise,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id));

  const remaining = currentItems.filter((current) => current.id !== itemId);
  const restaurantCheck = validateSameRestaurant(remaining[0]?.restaurantId ?? null, dish.restaurantId);
  if (!restaurantCheck.allowed) {
    throw new AppError(409, restaurantCheck.code, restaurantCheck.message, restaurantCheck.details);
  }

  const existingReplacement = remaining.find((current) => current.dishId === dishId);
  const nextQuantity = (existingReplacement?.quantity ?? 0) + quantity;
  const nextQuantityCheck = validateQuantity(nextQuantity);
  if (!nextQuantityCheck.allowed) {
    throw new AppError(400, nextQuantityCheck.code, nextQuantityCheck.message, nextQuantityCheck.details);
  }

  const nextTotal =
    remaining.reduce((sum, current) => sum + current.pricePaise * current.quantity, 0) +
    dish.pricePaise * quantity;
  budgetFailure(nextTotal, saved, request.requestBudgetPaise);
  const budgetCheck = validateCartBudget(nextTotal, profile.defaultBudgetPaise);
  if (!budgetCheck.allowed) {
    throw new AppError(409, budgetCheck.code, budgetCheck.message, budgetCheck.details);
  }

  await db.transaction(async (tx) => {
    // Claim the reviewed version before replacing anything.
    const updated = await tx.update(carts)
      .set({ version: cart.version + 1, updatedAt: new Date() })
      .where(and(eq(carts.id, cart.id), eq(carts.version, cart.version)))
      .returning({ id: carts.id });
    if (!updated.length) {
      throw new AppError(409, "CART_VERSION_MISMATCH", "Your cart changed. Review it before replacing an item.");
    }
    await tx.delete(cartItems).where(eq(cartItems.id, itemId));
    if (existingReplacement) {
      await tx
        .update(cartItems)
        .set({ quantity: existingReplacement.quantity + quantity })
        .where(eq(cartItems.id, existingReplacement.id));
    } else {
      await tx.insert(cartItems).values({
        id: createId("item"),
        cartId: cart.id,
        dishId,
        quantity,
      });
    }
  });
  await invalidateUserConfirmations(db, userId);
  return loadCartView(db, userId);
}
