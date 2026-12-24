import { and, eq, isNull } from "drizzle-orm";
import { paiseToRupees, rupeesToPaise } from "@twiggy/shared";
import { budgetApprovals, userPreferences, type Database } from "@twiggy/database";
import { createBearerToken, createId, hashToken } from "./crypto.js";
import { getProfile } from "./profile.js";
import { invalidateUserConfirmations } from "../commerce/confirmations.js";
import { AppError } from "../errors.js";

function approvalTtlMs(): number {
  return Number(process.env.BUDGET_APPROVAL_TTL_SECONDS ?? 300) * 1000;
}

export async function requestBudgetIncrease(
  db: Database,
  secret: string,
  userId: string,
  budgetRupees: number,
) {
  const profile = await getProfile(db, userId);
  const requestedPaise = rupeesToPaise(budgetRupees);
  const currentPaise = profile.budget === null ? null : rupeesToPaise(profile.budget);

  if (currentPaise !== null && requestedPaise <= currentPaise) {
    throw new AppError(
      400,
      "BUDGET_NOT_HIGHER",
      "The requested budget is not higher than the saved budget. Lower or equal budgets can be saved directly.",
      { current_budget: profile.budget, requested_budget: budgetRupees },
    );
  }
  if (currentPaise === null) {
    throw new AppError(
      400,
      "BUDGET_NOT_HIGHER",
      "No saved budget cap is set, so there is nothing to raise.",
    );
  }

  const approvalId = createBearerToken();
  const expiresAt = new Date(Date.now() + approvalTtlMs());
  await db.insert(budgetApprovals).values({
    id: createId("bap"),
    tokenHash: hashToken(approvalId, secret),
    userId,
    requestedBudgetPaise: requestedPaise,
    expiresAt,
  });

  return {
    approval_id: approvalId,
    current_budget: profile.budget,
    requested_budget: budgetRupees,
    expires_at: expiresAt.toISOString(),
    message:
      "Confirm this approval to raise the saved budget. This does not place an order and does not skip the ₹2,000 high-value confirmation.",
  };
}

export async function confirmBudgetIncrease(
  db: Database,
  secret: string,
  userId: string,
  approvalId: string,
) {
  const tokenHash = hashToken(approvalId, secret);

  await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(budgetApprovals)
      .where(eq(budgetApprovals.tokenHash, tokenHash))
      .for("update");
    const approval = rows[0];
    if (!approval) {
      throw new AppError(409, "BUDGET_APPROVAL_REQUIRED", "A valid budget approval ID is required.");
    }
    if (approval.userId !== userId) {
      throw new AppError(403, "FORBIDDEN", "This budget approval belongs to another user.");
    }
    if (approval.consumedAt) {
      throw new AppError(409, "CONFIRMATION_ALREADY_USED", "This budget approval was already used.");
    }
    if (approval.expiresAt.getTime() <= Date.now()) {
      throw new AppError(409, "CONFIRMATION_EXPIRED", "This budget approval has expired.");
    }

    const preferenceRows = await tx
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    const preferences = preferenceRows[0];
    if (!preferences) {
      throw new AppError(404, "PROFILE_NOT_FOUND", "The authenticated profile could not be loaded.");
    }

    await tx
      .update(userPreferences)
      .set({
        defaultBudgetPaise: approval.requestedBudgetPaise,
        profileVersion: preferences.profileVersion + 1,
        updatedAt: new Date(),
      })
      .where(eq(userPreferences.userId, userId));
    await tx
      .update(budgetApprovals)
      .set({ consumedAt: new Date() })
      .where(and(eq(budgetApprovals.id, approval.id), isNull(budgetApprovals.consumedAt)));
  });

  await invalidateUserConfirmations(db, userId);
  const profile = await getProfile(db, userId);
  return {
    ...profile,
    budget: profile.budget,
    approved_budget: profile.budget === null ? null : paiseToRupees(rupeesToPaise(profile.budget)),
  };
}
