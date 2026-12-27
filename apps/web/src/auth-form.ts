import { loginBodySchema, signupBodySchema } from "@twiggy/contracts";
import { CANONICAL_ALLERGENS, DIET_VALUES, SUPPORTED_CITIES, type Allergen, type City, type Diet } from "@twiggy/shared";

export type AccountDraft = { display_name: string; email: string; password: string };
export type TasteDraft = { city: City; address: string; diet: Diet; allergens: Allergen[]; budget: string };
export type LoginDraft = { email: string; password: string };
export type AuthSubmission =
  | { mode: "signup"; payload: AccountDraft & Omit<TasteDraft, "budget"> & { budget: number } }
  | { mode: "login"; payload: LoginDraft };
export type AuthErrors = Partial<Record<keyof AccountDraft | keyof TasteDraft, string>>;
export const DEFAULT_ACCOUNT: AccountDraft = { display_name: "", email: "", password: "" };
export const DEFAULT_TASTE: TasteDraft = { city: "Bengaluru", address: "", diet: "veg", allergens: [], budget: "500" };
export const BUDGET_PRESETS = [300, 500, 800, 1200] as const;

const accountSchema = signupBodySchema.pick({ display_name: true, email: true, password: true });
const tasteSchema = signupBodySchema.pick({ city: true, address: true, diet: true, allergens: true, budget: true });

export function validateAccount(account: AccountDraft): AuthErrors {
  const parsed = accountSchema.safeParse(account);
  if (parsed.success) return {};
  const errors: AuthErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if (key === "display_name") errors.display_name = "Enter your name (1–80 characters).";
    if (key === "email") errors.email = "Enter a valid email address.";
    if (key === "password") errors.password = "Use 8–100 characters for your password.";
  }
  return errors;
}

export function validateLogin(login: LoginDraft): AuthErrors {
  const parsed = loginBodySchema.safeParse(login);
  if (parsed.success) return {};
  const errors: AuthErrors = {};
  for (const issue of parsed.error.issues) {
    if (issue.path[0] === "email") errors.email = "Enter a valid email address.";
    if (issue.path[0] === "password") errors.password = "Enter your password.";
  }
  return errors;
}

export function validateTaste(taste: TasteDraft): AuthErrors {
  const amount = Number(taste.budget);
  const errors: AuthErrors = {};
  const parsed = tasteSchema.safeParse({ ...taste, budget: amount });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "address") errors.address = "Enter a delivery address (3–200 characters).";
      if (issue.path[0] === "budget") errors.budget = "Enter a budget between ₹1 and ₹1,00,000.";
      if (issue.path[0] === "city") errors.city = "Choose a supported city.";
      if (issue.path[0] === "diet") errors.diet = "Choose a saved diet.";
      if (issue.path[0] === "allergens") errors.allergens = "Choose from the listed allergens.";
    }
  }
  // Keep the original required, whole-rupee, minimum-₹1 signup input behaviour.
  if (!taste.budget.trim() || !Number.isInteger(amount) || amount < 1 || amount > 100000) errors.budget = "Enter a whole-rupee budget between ₹1 and ₹1,00,000.";
  if (!SUPPORTED_CITIES.includes(taste.city)) errors.city = "Choose a supported city.";
  if (!DIET_VALUES.includes(taste.diet)) errors.diet = "Choose a saved diet.";
  if (taste.allergens.some((item) => !CANONICAL_ALLERGENS.includes(item))) errors.allergens = "Choose from the listed allergens.";
  return errors;
}

// Explicitly serialize only the fields the existing auth endpoints accept.
export function signupSubmission(account: AccountDraft, taste: TasteDraft): AuthSubmission {
  return { mode: "signup", payload: {
    display_name: account.display_name, email: account.email, password: account.password,
    city: taste.city, address: taste.address, diet: taste.diet,
    allergens: [...taste.allergens], budget: Number(taste.budget),
  } };
}

export function loginSubmission(login: LoginDraft): AuthSubmission {
  return { mode: "login", payload: { email: login.email, password: login.password } };
}

export function toggleAllergen(selected: Allergen[], allergen: Allergen): Allergen[] {
  return selected.includes(allergen) ? selected.filter((item) => item !== allergen) : [...selected, allergen];
}

export type AuthDecision =
  | { kind: "advance" }
  | { kind: "invalid"; step: 1 | 2; errors: AuthErrors }
  | { kind: "submit"; submission: AuthSubmission };

// A successful first signup step is intentionally not an authentication request.
export function decideAuthAction(mode: "login" | "signup", step: 1 | 2, account: AccountDraft, taste: TasteDraft, login: LoginDraft): AuthDecision {
  if (mode === "login") {
    const errors = validateLogin(login);
    return Object.keys(errors).length ? { kind: "invalid", step, errors } : { kind: "submit", submission: loginSubmission(login) };
  }
  const accountErrors = validateAccount(account);
  if (Object.keys(accountErrors).length) return { kind: "invalid", step: 1, errors: accountErrors };
  if (step === 1) return { kind: "advance" };
  const tasteErrors = validateTaste(taste);
  return Object.keys(tasteErrors).length ? { kind: "invalid", step: 2, errors: tasteErrors } : { kind: "submit", submission: signupSubmission(account, taste) };
}
