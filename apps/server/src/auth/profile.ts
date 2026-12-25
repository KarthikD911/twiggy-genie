import { and, eq } from "drizzle-orm";
import { CITY_CENTERS, normalizeAllergens, normalizeDiet, paiseToRupees, rupeesToPaise, type City } from "@twiggy/shared";
import { addresses, userPreferences, users, type Database } from "@twiggy/database";
import { invalidateUserConfirmations } from "../commerce/confirmations.js";
import { AppError } from "../errors.js";

export async function getProfile(db: Database, userId: string) {
  const userRows = await db.select().from(users).where(eq(users.id, userId));
  const preferenceRows = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const addressRows = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));

  const user = userRows[0];
  const preferences = preferenceRows[0];
  const address = addressRows[0];
  if (!user || !preferences || !address) {
    throw new AppError(404, "PROFILE_NOT_FOUND", "The authenticated profile could not be loaded.");
  }

  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    user_type: user.userType,
    diet: preferences.diet,
    allergens: preferences.allergens,
    budget: preferences.defaultBudgetPaise === null ? null : paiseToRupees(preferences.defaultBudgetPaise),
    preference_memory_enabled: preferences.preferenceMemoryEnabled,
    city: address.city,
    address: address.addressText,
    latitude: address.latitude,
    longitude: address.longitude,
    location_note: address.addressText.includes("approximation")
      ? "City-centre coordinates are an approximation, not a precise home location."
      : null,
    profile_version: preferences.profileVersion,
  };
}

export async function updateProfile(
  db: Database,
  userId: string,
  patch: {
    display_name?: string;
    city?: City;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number | null;
  },
) {
  const current = await getProfile(db, userId);
  const nextDiet = patch.diet ? normalizeDiet(patch.diet) : current.diet;
  if (!nextDiet) {
    throw new AppError(400, "INVALID_DIET", "Diet must be veg, jain, eggetarian, or nonveg.");
  }

  let nextAllergens = current.allergens;
  if (patch.allergens) {
    const normalized = normalizeAllergens(patch.allergens);
    if (normalized.unknown.length > 0) {
      throw new AppError(400, "INVALID_ALLERGEN", "One or more allergens are not recognised.", {
        unknown: normalized.unknown,
      });
    }
    nextAllergens = normalized.allergens;
  }

  const currentBudgetPaise = current.budget === null ? null : rupeesToPaise(current.budget);
  if (patch.budget !== undefined) {
    const nextBudgetPaise = patch.budget === null ? null : rupeesToPaise(patch.budget);
    const raising =
      nextBudgetPaise === null
        ? currentBudgetPaise !== null
        : currentBudgetPaise !== null && nextBudgetPaise > currentBudgetPaise;
    if (raising) {
      throw new AppError(
        409,
        "BUDGET_APPROVAL_REQUIRED",
        "Raising the saved budget requires a separate authenticated approval. The current budget was not changed.",
        {
          current_budget: current.budget,
          requested_budget: patch.budget,
        },
      );
    }
  }

  const nextCity = patch.city ?? (current.city as City);
  const nextAddress = patch.address ?? current.address;
  const center = CITY_CENTERS[nextCity];

  await db.transaction(async (tx) => {
    if (patch.display_name) {
      await tx.update(users).set({ displayName: patch.display_name, updatedAt: new Date() }).where(eq(users.id, userId));
    }
    await tx
      .update(userPreferences)
      .set({
        diet: nextDiet,
        allergens: nextAllergens,
        defaultBudgetPaise:
          patch.budget === undefined
            ? current.budget === null
              ? null
              : rupeesToPaise(current.budget)
            : patch.budget === null
              ? null
              : rupeesToPaise(patch.budget),
        profileVersion: current.profile_version + 1,
        updatedAt: new Date(),
      })
      .where(eq(userPreferences.userId, userId));
    await tx
      .update(addresses)
      .set({
        addressText: nextAddress,
        city: nextCity,
        latitude: patch.city ? center.latitude : current.latitude,
        longitude: patch.city ? center.longitude : current.longitude,
      })
      .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
  });
  await invalidateUserConfirmations(db, userId);

  return getProfile(db, userId);
}
