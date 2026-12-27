import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import {
  HIGH_VALUE_THRESHOLD_PAISE,
  paiseToRupees,
  type Diet,
} from "@twiggy/shared";
import {
  addresses,
  cartItems,
  carts,
  dishes,
  orderConfirmations,
  orderItems,
  orderStatusHistory,
  orders,
  restaurants,
  userPreferences,
  type Database,
} from "@twiggy/database";
import { createBearerToken, createId, hashToken } from "../auth/crypto.js";
import {
  validateCartBudget,
  validateDishEligibility,
  type GuardProfile,
} from "../guardrails/guard.js";
import { AppError } from "../errors.js";
import { cartDeliveryEtaMinutes } from "./eta.js";
import { buildSafetyReceipt } from "./safety-receipt.js";
import {
  cartRequestConstraintsFromRow,
  effectiveGuardProfile,
  type CartRequestConstraints,
} from "./cart-constraints.js";

const STATUS_SEQUENCE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
type OrderStatus = (typeof STATUS_SEQUENCE)[number] | "CANCELLED";

type CheckoutItem = {
  cartItemId: string;
  dishId: string;
  name: string;
  quantity: number;
  pricePaise: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  prepMinutes: number;
  restaurantId: string;
  restaurantName: string;
  restaurantOpen: boolean;
  restaurantLat: number;
  restaurantLng: number;
};

type CheckoutSnapshot = {
  cartId: string;
  cartVersion: number;
  profile: GuardProfile;
  savedProfile: GuardProfile;
  requestConstraints: CartRequestConstraints;
  profileVersion: number;
  address: {
    addressText: string;
    city: string;
    latitude: number;
    longitude: number;
  };
  items: CheckoutItem[];
  totalPaise: number;
  cartFingerprint: string;
  addressFingerprint: string;
  restaurantId: string;
  restaurantName: string;
  deliveryEtaMinutes: number;
};

function confirmationTtlMs(): number {
  return Number(process.env.CONFIRMATION_TTL_SECONDS ?? 300) * 1000;
}

function demoSeconds(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function simulationEnabled(): boolean {
  return (process.env.DEMO_ORDER_SIMULATION ?? "true") === "true";
}

function hashValue(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function cartFingerprint(items: CheckoutItem[]): string {
  const payload = items
    .map(
      (item) =>
        `${item.dishId}:${item.quantity}:${item.pricePaise}:${item.restaurantOpen ? "open" : "closed"}`,
    )
    .sort()
    .join("|");
  return hashValue(payload);
}

function addressFingerprint(address: CheckoutSnapshot["address"]): string {
  return hashValue(
    `${address.addressText}|${address.city}|${address.latitude}|${address.longitude}`,
  );
}

async function loadCheckoutSnapshot(db: Database, userId: string): Promise<CheckoutSnapshot> {
  const preferenceRows = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const addressRows = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
  const cartRows = await db.select().from(carts).where(eq(carts.userId, userId));
  const preferences = preferenceRows[0];
  const address = addressRows[0];
  const cart = cartRows[0];
  if (!preferences || !address || !cart) {
    throw new AppError(404, "PROFILE_NOT_FOUND", "The authenticated profile could not be loaded.");
  }

  const items = await db
    .select({
      cartItemId: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      pricePaise: dishes.pricePaise,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      prepMinutes: dishes.prepMinutes,
      restaurantId: dishes.restaurantId,
      restaurantName: restaurants.name,
      restaurantOpen: restaurants.isOpen,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(cartItems.cartId, cart.id));

  const savedProfile: GuardProfile = {
    diet: preferences.diet as Diet,
    allergens: preferences.allergens,
    defaultBudgetPaise: preferences.defaultBudgetPaise,
  };
  const requestConstraints = cartRequestConstraintsFromRow(cart);
  const profile = effectiveGuardProfile(savedProfile, requestConstraints);
  const totalPaise = items.reduce((sum, item) => sum + item.pricePaise * item.quantity, 0);
  const first = items[0];
  return {
    cartId: cart.id,
    cartVersion: cart.version,
    profile,
    savedProfile,
    requestConstraints,
    profileVersion: preferences.profileVersion,
    address: {
      addressText: address.addressText,
      city: address.city,
      latitude: address.latitude,
      longitude: address.longitude,
    },
    items,
    totalPaise,
    cartFingerprint: cartFingerprint(items),
    addressFingerprint: addressFingerprint({
      addressText: address.addressText,
      city: address.city,
      latitude: address.latitude,
      longitude: address.longitude,
    }),
    restaurantId: first?.restaurantId ?? "",
    restaurantName: first?.restaurantName ?? "",
    deliveryEtaMinutes:
      cartDeliveryEtaMinutes(
        items.map((item) => item.prepMinutes),
        { latitude: first?.restaurantLat ?? 0, longitude: first?.restaurantLng ?? 0 },
        { latitude: address.latitude, longitude: address.longitude },
      ) ?? 0,
  };
}

function validateSnapshot(snapshot: CheckoutSnapshot) {
  if (snapshot.items.length === 0) {
    throw new AppError(409, "CART_EMPTY", "The cart is empty.");
  }
  if (!snapshot.address.addressText.trim()) {
    throw new AppError(409, "ADDRESS_REQUIRED", "A delivery address is required before checkout.");
  }

  for (const item of snapshot.items) {
    const eligibility = validateDishEligibility(
      snapshot.profile,
      { id: item.restaurantId, isOpen: item.restaurantOpen },
      {
        id: item.dishId,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
        pricePaise: item.pricePaise,
      },
      {
        savedAllergens: snapshot.savedProfile.allergens,
        requestAllergens: snapshot.requestConstraints.requestExcludeAllergens,
        savedDiet: snapshot.savedProfile.diet,
        requestDiet: snapshot.requestConstraints.requestDiet,
      },
    );
    if (!eligibility.allowed) {
      throw new AppError(409, eligibility.code, eligibility.message, eligibility.details);
    }
  }

  const requestBudget = snapshot.requestConstraints.requestBudgetPaise;
  if (
    requestBudget !== null &&
    snapshot.totalPaise > requestBudget &&
    (snapshot.savedProfile.defaultBudgetPaise === null || requestBudget <= snapshot.savedProfile.defaultBudgetPaise)
  ) {
    throw new AppError(409, "BUDGET_EXCEEDED", "The cart total is above the active request budget.", {
      total_paise: snapshot.totalPaise,
      budget_paise: requestBudget,
      request_budget_paise: requestBudget,
      saved_budget_paise: snapshot.savedProfile.defaultBudgetPaise,
    });
  }
  const budgetCheck = validateCartBudget(snapshot.totalPaise, snapshot.profile.defaultBudgetPaise);
  if (!budgetCheck.allowed) {
    throw new AppError(409, budgetCheck.code, budgetCheck.message, budgetCheck.details);
  }
}

function previewPayload(snapshot: CheckoutSnapshot, confirmationId: string, expiresAt: Date) {
  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    cart_version: snapshot.cartVersion,
    total: paiseToRupees(snapshot.totalPaise),
    requires_additional_confirmation: snapshot.totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
    high_value_threshold: 2000,
    items: snapshot.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      quantity: item.quantity,
      unit_price: paiseToRupees(item.pricePaise),
      line_total: paiseToRupees(item.pricePaise * item.quantity),
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      allergens: item.allergens,
    })),
    restaurant: {
      id: snapshot.restaurantId,
      name: snapshot.restaurantName,
    },
    address: {
      address: snapshot.address.addressText,
      city: snapshot.address.city,
    },
    fees: 0,
    delivery_eta_minutes: snapshot.deliveryEtaMinutes,
    guardrails: [
      "Saved profile rules and any active request restrictions were checked, including the stricter budget and the union of saved and request allergen exclusions.",
      "A confirmation ID proves that this authenticated client received a preview. It does not by itself prove that a human said yes.",
    ],
    safety_receipt: buildSafetyReceipt({
      profile: snapshot.savedProfile,
      requestConstraints: snapshot.requestConstraints,
      items: snapshot.items,
      totalPaise: snapshot.totalPaise,
      deliveryEtaMinutes: snapshot.deliveryEtaMinutes,
      addressText: snapshot.address.addressText,
      city: snapshot.address.city,
      confirmation: "awaiting",
      confirmationDetail: "Awaiting customer confirmation. Preview does not place an order.",
    }),
  };
}

export async function getSafetyReceipt(db: Database, userId: string) {
  const snapshot = await loadCheckoutSnapshot(db, userId);
  const pending = snapshot.items.length
    ? await db
        .select({
          confirmationStage: orderConfirmations.confirmationStage,
        })
        .from(orderConfirmations)
        .where(
          and(
            eq(orderConfirmations.userId, userId),
            eq(orderConfirmations.cartId, snapshot.cartId),
            eq(orderConfirmations.cartVersion, snapshot.cartVersion),
            eq(orderConfirmations.cartFingerprint, snapshot.cartFingerprint),
            isNull(orderConfirmations.consumedAt),
            isNull(orderConfirmations.invalidatedAt),
            gt(orderConfirmations.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(orderConfirmations.createdAt))
        .limit(1)
    : [];
  const previewed = pending[0];
  return buildSafetyReceipt({
    profile: snapshot.savedProfile,
    requestConstraints: snapshot.requestConstraints,
    items: snapshot.items,
    totalPaise: snapshot.totalPaise,
    deliveryEtaMinutes: snapshot.items.length === 0 ? null : snapshot.deliveryEtaMinutes,
    addressText: snapshot.address.addressText,
    city: snapshot.address.city,
    confirmation: snapshot.items.length === 0 ? "not_evaluated" : "awaiting",
    confirmationDetail:
      snapshot.items.length === 0
        ? "Add an item before confirmation can be requested."
        : previewed?.confirmationStage === "high_value"
          ? "Awaiting the second high-value confirmation. Preview does not place an order."
          : previewed
            ? "Awaiting customer confirmation. Preview does not place an order."
            : "Awaiting preview and customer confirmation.",
  });
}

async function insertConfirmation(
  db: Database,
  secret: string,
  userId: string,
  snapshot: CheckoutSnapshot,
  stage: "standard" | "high_value",
) {
  const confirmationId = createBearerToken();
  const expiresAt = new Date(Date.now() + confirmationTtlMs());
  await db.insert(orderConfirmations).values({
    id: createId("cnf"),
    tokenHash: hashToken(confirmationId, secret),
    userId,
    cartId: snapshot.cartId,
    cartVersion: snapshot.cartVersion,
    cartFingerprint: snapshot.cartFingerprint,
    profileVersion: snapshot.profileVersion,
    addressFingerprint: snapshot.addressFingerprint,
    validatedTotalPaise: snapshot.totalPaise,
    confirmationStage: stage,
    expiresAt,
  });
  return { confirmationId, expiresAt };
}

export async function previewOrder(db: Database, secret: string, userId: string) {
  const snapshot = await loadCheckoutSnapshot(db, userId);
  validateSnapshot(snapshot);
  const issued = await insertConfirmation(db, secret, userId, snapshot, "standard");
  return previewPayload(snapshot, issued.confirmationId, issued.expiresAt);
}

function serializeOrder(
  order: typeof orders.$inferSelect,
  items: Array<typeof orderItems.$inferSelect>,
  history: Array<typeof orderStatusHistory.$inferSelect>,
  restaurantName: string,
) {
  return {
    order_id: order.id,
    status: order.status,
    simulated: true,
    simulation_note: "This is a simulated order. No real food is being prepared or delivered.",
    restaurant: { id: order.restaurantId, name: restaurantName },
    items: items.map((item) => ({
      dish_id: item.dishId,
      name: item.dishName,
      quantity: item.quantity,
      unit_price: paiseToRupees(item.unitPricePaise),
      line_total: paiseToRupees(item.unitPricePaise * item.quantity),
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      allergens: item.allergens,
    })),
    subtotal: paiseToRupees(order.itemSubtotalPaise),
    fees: paiseToRupees(order.feesPaise),
    total: paiseToRupees(order.finalTotalPaise),
    delivery_eta_minutes: order.deliveryEtaMinutes,
    address: order.addressSnapshot,
    created_at: order.createdAt.toISOString(),
    updated_at: order.updatedAt.toISOString(),
    history: history.map((entry) => ({
      previous_status: entry.previousStatus,
      status: entry.newStatus,
      at: entry.createdAt.toISOString(),
    })),
  };
}

async function loadOrderView(db: Database, orderId: string) {
  const orderRows = await db.select().from(orders).where(eq(orders.id, orderId));
  const order = orderRows[0];
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "No order exists with that ID.");
  }
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const history = await db
    .select()
    .from(orderStatusHistory)
    .where(eq(orderStatusHistory.orderId, orderId))
    .orderBy(asc(orderStatusHistory.createdAt));
  const restaurantRows = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId));
  return serializeOrder(order, items, history, restaurantRows[0]?.name ?? order.restaurantId);
}

function targetStatus(createdAt: Date, now: Date): OrderStatus {
  if (!simulationEnabled()) return "PLACED";
  const elapsed = (now.getTime() - createdAt.getTime()) / 1000;
  if (elapsed >= demoSeconds("ORDER_DELIVERED_AFTER_SECONDS", 60)) return "DELIVERED";
  if (elapsed >= demoSeconds("ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS", 30)) return "OUT_FOR_DELIVERY";
  if (elapsed >= demoSeconds("ORDER_PREPARING_AFTER_SECONDS", 12)) return "PREPARING";
  if (elapsed >= demoSeconds("ORDER_ACCEPTED_AFTER_SECONDS", 5)) return "ACCEPTED";
  return "PLACED";
}

async function reconcileOrder(db: Database, orderId: string) {
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    const order = rows[0];
    if (!order || order.status === "CANCELLED" || order.cancelledAt) {
      return;
    }
    const desired = targetStatus(order.createdAt, new Date());
    const currentIndex = STATUS_SEQUENCE.indexOf(order.status as (typeof STATUS_SEQUENCE)[number]);
    const desiredIndex = STATUS_SEQUENCE.indexOf(desired as (typeof STATUS_SEQUENCE)[number]);
    if (currentIndex < 0 || desiredIndex <= currentIndex) {
      return;
    }
    let previous = order.status;
    for (let index = currentIndex + 1; index <= desiredIndex; index += 1) {
      const next = STATUS_SEQUENCE[index];
      if (!next) continue;
      await tx.insert(orderStatusHistory).values({
        id: createId("osh"),
        orderId,
        previousStatus: previous,
        newStatus: next,
      });
      previous = next;
    }
    await tx
      .update(orders)
      .set({ status: desired, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
  });
}

export async function placeOrder(db: Database, secret: string, userId: string, confirmationId: string | undefined) {
  if (!confirmationId) {
    throw new AppError(409, "CONFIRMATION_REQUIRED", "A valid confirmation ID from preview_order is required.");
  }

  const tokenHash = hashToken(confirmationId, secret);

  const result = await db.transaction(async (tx) => {
    const confirmationRows = await tx
      .select()
      .from(orderConfirmations)
      .where(eq(orderConfirmations.tokenHash, tokenHash))
      .for("update");
    const confirmation = confirmationRows[0];
    if (!confirmation) {
      throw new AppError(409, "CONFIRMATION_REQUIRED", "The confirmation ID is missing or invalid.");
    }
    if (confirmation.userId !== userId) {
      throw new AppError(403, "FORBIDDEN", "This confirmation belongs to another user.");
    }
    if (confirmation.consumedAt && confirmation.orderId) {
      return { kind: "existing" as const, orderId: confirmation.orderId };
    }
    if (confirmation.consumedAt) {
      throw new AppError(409, "CONFIRMATION_ALREADY_USED", "This confirmation ID was already used.");
    }
    if (confirmation.expiresAt.getTime() <= Date.now()) {
      throw new AppError(409, "CONFIRMATION_EXPIRED", "This confirmation ID has expired.");
    }

    await tx.select().from(carts).where(eq(carts.id, confirmation.cartId)).for("update");
    const snapshot = await loadCheckoutSnapshot(tx as unknown as Database, userId);
    validateSnapshot(snapshot);

    if (confirmation.invalidatedAt) {
      throw new AppError(409, "CONFIRMATION_STALE", "This confirmation is no longer valid because the cart, profile, address, price, availability, or request restrictions changed.");
    }

    const stale =
      snapshot.cartId !== confirmation.cartId ||
      snapshot.cartVersion !== confirmation.cartVersion ||
      snapshot.cartFingerprint !== confirmation.cartFingerprint ||
      snapshot.profileVersion !== confirmation.profileVersion ||
      snapshot.addressFingerprint !== confirmation.addressFingerprint ||
      snapshot.totalPaise !== confirmation.validatedTotalPaise;
    if (stale) {
      await tx
        .update(orderConfirmations)
        .set({ invalidatedAt: new Date() })
        .where(eq(orderConfirmations.id, confirmation.id));
      throw new AppError(
        409,
        snapshot.cartVersion !== confirmation.cartVersion ? "CART_VERSION_MISMATCH" : "CONFIRMATION_STALE",
        "The cart, profile, address, price, or availability changed after the preview.",
      );
    }

    if (snapshot.totalPaise > HIGH_VALUE_THRESHOLD_PAISE && confirmation.confirmationStage !== "high_value") {
      await tx
        .update(orderConfirmations)
        .set({ consumedAt: new Date() })
        .where(eq(orderConfirmations.id, confirmation.id));
      const nextId = createBearerToken();
      const expiresAt = new Date(Date.now() + confirmationTtlMs());
      await tx.insert(orderConfirmations).values({
        id: createId("cnf"),
        tokenHash: hashToken(nextId, secret),
        userId,
        cartId: snapshot.cartId,
        cartVersion: snapshot.cartVersion,
        cartFingerprint: snapshot.cartFingerprint,
        profileVersion: snapshot.profileVersion,
        addressFingerprint: snapshot.addressFingerprint,
        validatedTotalPaise: snapshot.totalPaise,
        confirmationStage: "high_value",
        expiresAt,
      });
      return {
        kind: "high_value" as const,
        confirmationId: nextId,
        expiresAt,
        totalPaise: snapshot.totalPaise,
      };
    }

    const orderId = createId("ord");
    await tx.insert(orders).values({
      id: orderId,
      userId,
      restaurantId: snapshot.restaurantId,
      addressSnapshot: {
        address: snapshot.address.addressText,
        city: snapshot.address.city,
        latitude: snapshot.address.latitude,
        longitude: snapshot.address.longitude,
      },
      itemSubtotalPaise: snapshot.totalPaise,
      feesPaise: 0,
      finalTotalPaise: snapshot.totalPaise,
      deliveryEtaMinutes: snapshot.deliveryEtaMinutes,
      status: "PLACED",
    });
    for (const item of snapshot.items) {
      await tx.insert(orderItems).values({
        id: createId("oit"),
        orderId,
        dishId: item.dishId,
        dishName: item.name,
        quantity: item.quantity,
        unitPricePaise: item.pricePaise,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
      });
    }
    await tx.insert(orderStatusHistory).values({
      id: createId("osh"),
      orderId,
      previousStatus: null,
      newStatus: "PLACED",
    });
    await tx
      .update(orderConfirmations)
      .set({ consumedAt: new Date(), orderId })
      .where(eq(orderConfirmations.id, confirmation.id));
    await tx.delete(cartItems).where(eq(cartItems.cartId, snapshot.cartId));
    await tx
      .update(carts)
      .set({
        version: snapshot.cartVersion + 1,
        requestBudgetPaise: null,
        requestExcludeAllergens: [],
        requestDiet: null,
        activeConversationId: null,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, snapshot.cartId));

    return { kind: "placed" as const, orderId };
  });

  if (result.kind === "high_value") {
    throw new AppError(
      409,
      "HIGH_VALUE_RECONFIRMATION_REQUIRED",
      "This order is above ₹2,000 and needs a separate confirmation. No order was placed.",
      {
        confirmation_id: result.confirmationId,
        expires_at: result.expiresAt.toISOString(),
        total: paiseToRupees(result.totalPaise),
        high_value_threshold: 2000,
      },
    );
  }

  const order = await loadOrderView(db, result.orderId);
  return {
    ...order,
    idempotent_retry: result.kind === "existing",
  };
}

export async function trackOrder(db: Database, userId: string, orderId: string) {
  const rows = await db.select().from(orders).where(eq(orders.id, orderId));
  const order = rows[0];
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "No order exists with that ID.");
  }
  if (order.userId !== userId) {
    throw new AppError(403, "FORBIDDEN", "You can only track your own orders.");
  }
  await reconcileOrder(db, orderId);
  return loadOrderView(db, orderId);
}

export async function cancelOrder(db: Database, userId: string, orderId: string, reason?: string) {
  const rows = await db.select().from(orders).where(eq(orders.id, orderId));
  const order = rows[0];
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "No order exists with that ID.");
  }
  if (order.userId !== userId) {
    throw new AppError(403, "FORBIDDEN", "You can only cancel your own orders.");
  }

  await reconcileOrder(db, orderId);

  await db.transaction(async (tx) => {
    const locked = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    const current = locked[0];
    if (!current) {
      throw new AppError(404, "ORDER_NOT_FOUND", "No order exists with that ID.");
    }
    if (current.status !== "PLACED" && current.status !== "ACCEPTED") {
      throw new AppError(
        409,
        "ORDER_NOT_CANCELLABLE",
        "Orders can be cancelled only while they are PLACED or ACCEPTED, before preparation begins.",
        { status: current.status, reason: reason ?? null },
      );
    }
    await tx
      .update(orders)
      .set({ status: "CANCELLED", cancelledAt: new Date(), updatedAt: new Date() })
      .where(eq(orders.id, orderId));
    await tx.insert(orderStatusHistory).values({
      id: createId("osh"),
      orderId,
      previousStatus: current.status,
      newStatus: "CANCELLED",
    });
  });

  return loadOrderView(db, orderId);
}

export async function listOrders(db: Database, userId: string) {
  const rows = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt));
  const views = [];
  for (const row of rows) {
    await reconcileOrder(db, row.id);
    views.push(await loadOrderView(db, row.id));
  }
  return { orders: views };
}
