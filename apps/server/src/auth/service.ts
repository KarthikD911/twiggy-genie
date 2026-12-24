import { and, eq, isNull } from "drizzle-orm";
import {
  CITY_CENTERS,
  DEFAULT_EVAL_BUDGET_RUPEES,
  normalizeAllergens,
  normalizeDiet,
  rupeesToPaise,
  type City,
  type Diet,
} from "@twiggy/shared";
import {
  addresses,
  authTokens,
  carts,
  userPreferences,
  users,
  type Database,
} from "@twiggy/database";
import { AppError } from "../errors.js";
import { createBearerToken, createId, hashPassword, hashToken, verifyPassword } from "./crypto.js";

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7;

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  userType: string;
};

function requireDiet(value: string): Diet {
  const diet = normalizeDiet(value);
  if (!diet) {
    throw new AppError(400, "INVALID_DIET", "Diet must be veg, jain, eggetarian, or nonveg.");
  }
  return diet;
}

function requireAllergens(values: string[]): string[] {
  const normalized = normalizeAllergens(values);
  if (normalized.unknown.length > 0) {
    throw new AppError(400, "INVALID_ALLERGEN", "One or more allergens are not recognised.", {
      unknown: normalized.unknown,
    });
  }
  return normalized.allergens;
}

async function issueToken(db: Database, userId: string, secret: string): Promise<string> {
  const token = createBearerToken();
  await db.insert(authTokens).values({
    id: createId("tok"),
    userId,
    tokenHash: hashToken(token, secret),
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
  });
  return token;
}

async function createUserWithProfile(
  db: Database,
  input: {
    email: string;
    password: string;
    displayName: string;
    userType: "normal" | "evaluation";
    city: City;
    address: string;
    diet: Diet;
    allergens: string[];
    budgetRupees: number | null;
  },
): Promise<AuthUser> {
  const userId = createId("usr");
  const passwordHash = await hashPassword(input.password);
  const center = CITY_CENTERS[input.city];

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: userId,
      email: input.email.toLowerCase(),
      passwordHash,
      displayName: input.displayName,
      userType: input.userType,
    });
    await tx.insert(userPreferences).values({
      userId,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudgetPaise: input.budgetRupees === null ? null : rupeesToPaise(input.budgetRupees),
    });
    await tx.insert(addresses).values({
      id: createId("addr"),
      userId,
      label: "Home",
      addressText: input.address,
      city: input.city,
      latitude: center.latitude,
      longitude: center.longitude,
      isDefault: true,
    });
    await tx.insert(carts).values({
      id: createId("cart"),
      userId,
      status: "active",
      version: 1,
    });
  });

  return {
    id: userId,
    email: input.email.toLowerCase(),
    displayName: input.displayName,
    userType: input.userType,
  };
}

export async function signup(
  db: Database,
  secret: string,
  input: {
    email: string;
    password: string;
    displayName: string;
    city: City;
    address: string;
    diet: string;
    allergens: string[];
    budget?: number;
  },
) {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email.toLowerCase()));
  if (existing[0]) {
    throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists.");
  }

  const user = await createUserWithProfile(db, {
    email: input.email,
    password: input.password,
    displayName: input.displayName,
    userType: "normal",
    city: input.city,
    address: input.address,
    diet: requireDiet(input.diet),
    allergens: requireAllergens(input.allergens),
    budgetRupees: input.budget ?? null,
  });
  const token = await issueToken(db, user.id, secret);
  return { token, user };
}

export async function login(db: Database, secret: string, email: string, password: string) {
  const rows = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  const user = rows[0];
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
  }
  const token = await issueToken(db, user.id, secret);
  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      userType: user.userType,
    },
  };
}

export async function logout(db: Database, secret: string, token: string) {
  await db
    .update(authTokens)
    .set({ revokedAt: new Date() })
    .where(eq(authTokens.tokenHash, hashToken(token, secret)));
}

export async function authenticate(db: Database, secret: string, token: string | undefined): Promise<AuthUser> {
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "A bearer token is required.");
  }

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      userType: users.userType,
      expiresAt: authTokens.expiresAt,
      revokedAt: authTokens.revokedAt,
    })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .where(and(eq(authTokens.tokenHash, hashToken(token, secret)), isNull(authTokens.revokedAt)));

  const row = rows[0];
  if (!row || row.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, "UNAUTHORIZED", "The bearer token is invalid or expired.");
  }

  return {
    id: row.userId,
    email: row.email,
    displayName: row.displayName,
    userType: row.userType,
  };
}

export async function createEvalUser(
  db: Database,
  secret: string,
  input: { diet: string; allergens: string[]; city: City; budget?: number },
) {
  const suffix = createId("eval");
  const user = await createUserWithProfile(db, {
    email: `${suffix}@eval.twiggy.local`,
    password: createBearerToken(),
    displayName: "Evaluation user",
    userType: "evaluation",
    city: input.city,
    address: CITY_CENTERS[input.city].label,
    diet: requireDiet(input.diet),
    allergens: requireAllergens(input.allergens),
    budgetRupees: input.budget ?? DEFAULT_EVAL_BUDGET_RUPEES,
  });
  const token = await issueToken(db, user.id, secret);
  return { token, userId: user.id };
}
