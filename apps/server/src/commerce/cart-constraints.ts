import { and, eq } from "drizzle-orm";
import { rupeesToPaise, type Diet } from "@twiggy/shared";
import { carts, type Database } from "@twiggy/database";
import { createId } from "../auth/crypto.js";
import type { GuardProfile } from "../guardrails/guard.js";
import type { ConversationConstraints } from "../genie/state.js";
import { isRequestBudgetReset, parseRequestDietChange, parseLiftedAllergens, parseRequestBudgetRaise } from "../genie/language.js";
import type { z } from "zod";
import type { requestConstraintsPatchSchema } from "@twiggy/contracts";
import { AppError } from "../errors.js";
import { invalidateUserConfirmations } from "./confirmations.js";

export type CartRequestConstraints = {
  requestBudgetPaise: number | null;
  requestExcludeAllergens: string[];
  requestDiet: string | null;
  activeConversationId: string | null;
};

const DIET_RANK: Record<string, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export function emptyCartRequestConstraints(): CartRequestConstraints {
  return {
    requestBudgetPaise: null,
    requestExcludeAllergens: [],
    requestDiet: null,
    activeConversationId: null,
  };
}

export function cartRequestConstraintsFromRow(cart: {
  requestBudgetPaise?: number | null;
  requestExcludeAllergens?: string[] | null;
  requestDiet?: string | null;
  activeConversationId?: string | null;
}): CartRequestConstraints {
  return {
    requestBudgetPaise: cart.requestBudgetPaise ?? null,
    requestExcludeAllergens: cart.requestExcludeAllergens ?? [],
    requestDiet: cart.requestDiet ?? null,
    activeConversationId: cart.activeConversationId ?? null,
  };
}

export function effectiveGuardProfile(
  profile: GuardProfile,
  constraints: CartRequestConstraints,
): GuardProfile {
  const savedBudget = profile.defaultBudgetPaise;
  const requestBudget = constraints.requestBudgetPaise;
  const defaultBudgetPaise =
    savedBudget === null ? requestBudget : requestBudget === null ? savedBudget : Math.min(savedBudget, requestBudget);
  const requestDiet = constraints.requestDiet;
  const diet =
    requestDiet && (DIET_RANK[requestDiet] ?? 0) > (DIET_RANK[profile.diet] ?? 0)
      ? (requestDiet as Diet)
      : profile.diet;
  return {
    diet,
    allergens: [...new Set([...profile.allergens, ...constraints.requestExcludeAllergens])],
    defaultBudgetPaise,
  };
}

export function constraintsFromConversation(constraints: ConversationConstraints): Omit<CartRequestConstraints, "activeConversationId"> {
  return {
    requestBudgetPaise:
      constraints.maxBudgetRupees === undefined ? null : rupeesToPaise(constraints.maxBudgetRupees),
    requestExcludeAllergens: [...new Set(constraints.excludeAllergens ?? [])],
    requestDiet: constraints.dietHint ?? null,
  };
}

function stricterBudget(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  if (right === null) return left;
  return Math.min(left, right);
}

function stricterDiet(left: string | null, right: string | null): string | null {
  if (!left) return right;
  if (!right) return left;
  return (DIET_RANK[right] ?? 0) > (DIET_RANK[left] ?? 0) ? right : left;
}

function mergeCartRequestConstraints(
  current: CartRequestConstraints,
  incoming: CartRequestConstraints,
): CartRequestConstraints {
  return {
    requestBudgetPaise: stricterBudget(current.requestBudgetPaise, incoming.requestBudgetPaise),
    requestExcludeAllergens: [...new Set([...current.requestExcludeAllergens, ...incoming.requestExcludeAllergens])],
    requestDiet: stricterDiet(current.requestDiet, incoming.requestDiet),
    activeConversationId: incoming.activeConversationId ?? current.activeConversationId,
  };
}

export function applyExplicitRelaxation(constraints: CartRequestConstraints, message: string): CartRequestConstraints {
  const raisedBudget = parseRequestBudgetRaise(message);
  const lifted = parseLiftedAllergens(message);
  const diet = parseRequestDietChange(message);
  return {
    ...constraints,
    requestBudgetPaise: isRequestBudgetReset(message) ? null : raisedBudget === undefined ? constraints.requestBudgetPaise : rupeesToPaise(raisedBudget),
    requestDiet: diet === undefined ? constraints.requestDiet : diet,
    requestExcludeAllergens: constraints.requestExcludeAllergens.filter(
      (allergen) => !lifted.includes(allergen as (typeof lifted)[number]),
    ),
  };
}

function sameConstraints(left: CartRequestConstraints, right: CartRequestConstraints): boolean {
  return (
    left.requestBudgetPaise === right.requestBudgetPaise &&
    left.requestDiet === right.requestDiet &&
    left.activeConversationId === right.activeConversationId &&
    left.requestExcludeAllergens.join(",") === right.requestExcludeAllergens.join(",")
  );
}

async function getOrCreateCartRow(db: Database, userId: string) {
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

export async function syncCartRequestConstraints(
  db: Database,
  userId: string,
  conversationId: string,
  constraints: ConversationConstraints,
  message = "",
): Promise<CartRequestConstraints> {
  const cart = await getOrCreateCartRow(db, userId);
  const current = cartRequestConstraintsFromRow(cart);
  const incoming: CartRequestConstraints = {
    ...constraintsFromConversation(constraints),
    activeConversationId: conversationId,
  };
  const hasApplicable =
    incoming.requestBudgetPaise !== null || incoming.requestExcludeAllergens.length > 0 || incoming.requestDiet !== null;
  const relaxing = parseRequestBudgetRaise(message) !== undefined || parseLiftedAllergens(message).length > 0 ||
    parseRequestDietChange(message) !== undefined || isRequestBudgetReset(message);
  if (!hasApplicable && !relaxing && current.activeConversationId !== conversationId) {
    return current;
  }
  const next = applyExplicitRelaxation(
    mergeCartRequestConstraints(current, hasApplicable || current.activeConversationId === conversationId ? incoming : current),
    message,
  );
  next.activeConversationId = conversationId;
  if (sameConstraints(current, next)) {
    return current;
  }
  await persistConstraints(db, userId, cart, next);
  return next;
}

type RequestPatch = z.infer<typeof requestConstraintsPatchSchema>;

export function applyRequestConstraintsPatch(current: CartRequestConstraints, patch: RequestPatch): CartRequestConstraints {
  return {
    ...current,
    requestDiet: patch.diet === undefined ? current.requestDiet : patch.diet,
    requestBudgetPaise: patch.budget === undefined ? current.requestBudgetPaise : patch.budget === null ? null : rupeesToPaise(patch.budget),
    requestExcludeAllergens: patch.exclude_allergens === undefined ? current.requestExcludeAllergens : [...new Set(patch.exclude_allergens)],
  };
}

export async function updateRequestConstraints(db: Database, userId: string, patch: RequestPatch) {
  const cart = await getOrCreateCartRow(db, userId);
  if (cart.version !== patch.version) throw new AppError(409, "CART_VERSION_MISMATCH", "Your cart changed. Refresh before editing request filters.");
  const current = cartRequestConstraintsFromRow(cart);
  const next = applyRequestConstraintsPatch(current, patch);
  if (!sameConstraints(current, next)) await persistConstraints(db, userId, cart, next);
}

async function persistConstraints(db: Database, userId: string, cart: { id: string; version: number }, next: CartRequestConstraints) {
  const updated = await db
    .update(carts)
    .set({
      requestBudgetPaise: next.requestBudgetPaise,
      requestExcludeAllergens: next.requestExcludeAllergens,
      requestDiet: next.requestDiet,
      activeConversationId: next.activeConversationId,
      version: cart.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(carts.id, cart.id), eq(carts.version, cart.version)))
    .returning({ id: carts.id });
  if (!updated.length) throw new AppError(409, "CART_VERSION_MISMATCH", "Your cart changed. Refresh before editing request filters.");
  await invalidateUserConfirmations(db, userId);
}

export async function clearCartRequestConstraints(db: Database, userId: string): Promise<void> {
  const cart = await getOrCreateCartRow(db, userId);
  const current = cartRequestConstraintsFromRow(cart);
  if (sameConstraints(current, emptyCartRequestConstraints())) {
    return;
  }
  await db
    .update(carts)
    .set({
      requestBudgetPaise: null,
      requestExcludeAllergens: [],
      requestDiet: null,
      activeConversationId: null,
      version: cart.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(carts.id, cart.id));
  await invalidateUserConfirmations(db, userId);
}
