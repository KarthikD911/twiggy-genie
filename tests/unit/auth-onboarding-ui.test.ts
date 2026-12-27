import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { signupBodySchema, loginBodySchema } from "@twiggy/contracts";
import { CANONICAL_ALLERGENS, DIET_VALUES, SUPPORTED_CITIES } from "@twiggy/shared";
import {
  DEFAULT_ACCOUNT, DEFAULT_TASTE, BUDGET_PRESETS, validateAccount, validateLogin,
  validateTaste, signupSubmission, loginSubmission, toggleAllergen, decideAuthAction,
} from "../../apps/web/src/auth-form";
import { AuthPage, TasteFields } from "../../apps/web/src/components/AuthPage";

const account = { display_name: "Test User", email: "test@example.invalid", password: "example-password" };
const taste = { ...DEFAULT_TASTE, address: "Example delivery address", allergens: ["peanut", "tree_nut"] as typeof DEFAULT_TASTE.allergens, budget: "800" };
const noop = () => undefined;
const asyncNoop = async () => undefined;
describe("auth onboarding UI and existing contracts", () => {
  it("passes the exact original signup payload to the shared schema", () => {
    const submission = signupSubmission(account, taste);
    expect(submission).toEqual({ mode: "signup", payload: { ...account, ...taste, budget: 800 } });
    expect(signupBodySchema.safeParse(submission.payload).success).toBe(true);
    expect(Object.keys(submission.payload).sort()).toEqual(["address", "allergens", "budget", "city", "diet", "display_name", "email", "password"]);
    expect(validateAccount(account)).toEqual({});
    expect(validateTaste(taste)).toEqual({});
  });
  it("validates account basics without asking for delivery details in step one", () => {
    expect(validateAccount(DEFAULT_ACCOUNT)).toMatchObject({ display_name: expect.any(String), email: expect.any(String), password: expect.any(String) });
    expect(validateAccount({ ...account, password: "short" })).toHaveProperty("password");
    expect(validateAccount({ ...account, password: "x".repeat(101) })).toHaveProperty("password");
    expect(validateAccount({ ...account, display_name: "  " })).toHaveProperty("display_name");
    expect(validateAccount({ ...account, email: "not-an-email" })).toHaveProperty("email");
    expect(validateAccount({ ...account, password: "abcdefgh" })).toEqual({});
  });
  it("validates delivery address and the original positive whole-rupee budget with backend max", () => {
    expect(validateTaste({ ...taste, address: "x" })).toHaveProperty("address");
    for (const budget of ["", "0", "-1", "100001", "NaN", "1.5"]) expect(validateTaste({ ...taste, budget })).toHaveProperty("budget");
    for (const budget of ["1", "300", "500", "800", "1200", "100000"]) expect(validateTaste({ ...taste, budget })).toEqual({});
  });
  it("only submits after both signup steps, preserves the account data, and never submits an invalid taste profile", () => {
    const login = { email: "", password: "" };
    expect(decideAuthAction("signup", 1, account, DEFAULT_TASTE, login)).toEqual({ kind: "advance" });
    expect(decideAuthAction("signup", 2, account, DEFAULT_TASTE, login)).toMatchObject({ kind: "invalid", step: 2, errors: { address: expect.any(String) } });
    expect(decideAuthAction("signup", 2, DEFAULT_ACCOUNT, taste, login)).toMatchObject({ kind: "invalid", step: 1 });
    expect(decideAuthAction("signup", 2, account, taste, login)).toEqual({ kind: "submit", submission: signupSubmission(account, taste) });
    expect(decideAuthAction("login", 1, DEFAULT_ACCOUNT, DEFAULT_TASTE, account)).toEqual({ kind: "submit", submission: loginSubmission(account) });
  });
  it("does not apply signup password length to existing login accounts", () => {
    const login = { email: account.email, password: "x" };
    expect(validateLogin(login)).toEqual({});
    expect(loginSubmission(login)).toEqual({ mode: "login", payload: login });
    expect(loginBodySchema.safeParse(loginSubmission(login).payload).success).toBe(true);
    expect(validateLogin({ ...login, password: "" })).toHaveProperty("password");
  });
  it("supports every canonical option and preserves independent allergy selections", () => {
    expect(toggleAllergen([], "peanut")).toEqual(["peanut"]);
    expect(toggleAllergen(["peanut"], "tree_nut")).toEqual(["peanut", "tree_nut"]);
    expect(toggleAllergen(["peanut", "tree_nut"], "peanut")).toEqual(["tree_nut"]);
    const html = renderToStaticMarkup(createElement(TasteFields, { taste, setTaste: noop, errors: {} }));
    for (const city of SUPPORTED_CITIES) expect(html).toContain(`value="${city}"`);
    for (const diet of DIET_VALUES) expect(html).toContain(`value="${diet}"`);
    for (const allergen of CANONICAL_ALLERGENS) expect(html).toContain(`value="${allergen}"`);
    expect(html).toMatch(/<input(?=[^>]*name="allergens")(?=[^>]*value="peanut")(?=[^>]*checked="")[^>]*>/);
    expect(html).toContain("not a guarantee against cross-contact");
    for (const budget of BUDGET_PRESETS) expect(html).toContain(`₹${budget.toLocaleString("en-IN")}`);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });
  it("shows a two-step initial form, labels the mock trust preview, and preserves evaluation access", () => {
    const html = renderToStaticMarkup(createElement(AuthPage, { brand: "Twiggy Genie", error: null, busy: false, onAuth: asyncNoop, onClearError: noop, onEvaluation: asyncNoop, onShowcase: noop }));
    expect(html).toContain("Step 1 of 2");
    expect(html).toContain("Continue to taste profile");
    expect(html).toContain("Full name");
    expect(html).toContain("Show password");
    expect(html).not.toContain('name="address"');
    expect(html).toContain("Example Trust Shield");
    expect(html).toContain("Illustrative MCP verification");
    expect(html).toContain("Start an evaluation session");
    expect(html).toContain("View evaluation showcase");
    expect(html).not.toContain("Fill demo credentials");
  });
  it("keeps a server error visible in the form and disables auth actions while busy", () => {
    const html = renderToStaticMarkup(createElement(AuthPage, { brand: "Twiggy Genie", error: "Authentication failed.", busy: true, onAuth: asyncNoop, onClearError: noop, onEvaluation: asyncNoop, onShowcase: noop }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Authentication failed.");
    expect(html).toMatch(/<fieldset[^>]*disabled=""/);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });
});
