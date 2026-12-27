import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CANONICAL_ALLERGENS, DIET_VALUES, SUPPORTED_CITIES, type Allergen, type City } from "@twiggy/shared";
import {
  BUDGET_PRESETS, DEFAULT_ACCOUNT, DEFAULT_TASTE, decideAuthAction, toggleAllergen,
  type AccountDraft, type AuthErrors, type AuthSubmission, type LoginDraft, type TasteDraft,
} from "../auth-form";

const DIET_LABELS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };
const ALLERGEN_LABELS: Record<Allergen, string> = {
  peanut: "Peanuts", tree_nut: "Tree nuts", dairy: "Dairy", gluten: "Gluten",
  soy: "Soy", egg: "Eggs", shellfish: "Shellfish",
};

export function AuthHero({ brand }: { brand: ReactNode }) {
  return <section className="auth-story auth-hero">
    <div className="auth-hero-inner">
      {brand}
      <div className="auth-story-copy">
        <h2>Good food.<br/><span>Zero guesswork.</span></h2>
        <p>Your AI food concierge for MCP-verified menu options, budget guardrails and preference memory.</p>
      </div>
      <div className="auth-editorial">
        <div className="auth-editorial-photo food-image food-paneer" role="img" aria-label="Illustrative paneer curry photography"><span className="auth-image-caption">Illustrative food photography</span></div>
        <div className="auth-float auth-float-chat"><span className="auth-float-icon" aria-hidden="true">✦</span><div><small>Example request</small><strong>Kuch teekha &amp; veg under ₹500</strong></div></div>
        <div className="auth-float auth-float-trust"><span className="auth-float-icon auth-shield-icon" aria-hidden="true">✓</span><div><small>Example Trust Shield</small><strong>7/7 applicable checks</strong><span>Illustrative MCP verification</span></div></div>
      </div>
      <div className="auth-feature-pills">
        <span>✦ Hinglish concierge</span><span>✓ Hard budget guardrails</span><span>↻ Preference memory</span>
      </div>
      <p className="auth-hero-footer">Genie proposes. You review and approve every simulated order.</p>
    </div>
  </section>;
}

function InputField({ label, name, error, children }: { label: string; name: string; error?: string; children: ReactNode }) {
  return <div className="auth-field">
    <label htmlFor={`auth-${name}`}>{label}</label>
    {children}
    {error && <p id={`auth-${name}-error`} className="auth-field-error">{error}</p>}
  </div>;
}

function fieldAria(name: string, error?: string, helper?: string) {
  return { id: `auth-${name}`, name, "aria-invalid": Boolean(error), "aria-describedby": [error ? `auth-${name}-error` : "", helper ?? ""].filter(Boolean).join(" ") || undefined };
}

function PasswordField({ value, onChange, signup, error }: { value: string; onChange: (value: string) => void; signup: boolean; error?: string }) {
  const [visible, setVisible] = useState(false);
  return <InputField label="Password" name="password" error={error}>
    <div className="auth-password-wrap">
      <input {...fieldAria("password", error, signup ? "auth-password-help" : undefined)} type={visible ? "text" : "password"} autoComplete={signup ? "new-password" : "current-password"} value={value} onChange={(e) => onChange(e.target.value)} placeholder={signup ? "Create a password" : "Enter your password"} required minLength={signup ? 8 : undefined} maxLength={signup ? 100 : undefined} />
      <button className="auth-password-toggle" type="button" aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} onClick={() => setVisible(!visible)}>
        <span className={`auth-eye-icon ${visible ? "auth-eye-visible" : ""}`} aria-hidden="true"/><span>{visible ? "Hide" : "Show"}</span>
      </button>
    </div>
    {signup && <p id="auth-password-help" className={`auth-password-help ${value.length >= 8 && value.length <= 100 ? "auth-password-valid" : ""}`}><span aria-hidden="true">{value.length >= 8 && value.length <= 100 ? "✓" : "○"}</span> At least 8 characters{value.length > 100 ? " (maximum 100)" : ""}</p>}
  </InputField>;
}

export function TasteFields({ taste, setTaste, errors }: { taste: TasteDraft; setTaste: (value: TasteDraft) => void; errors: AuthErrors }) {
  return <>
    <InputField label="City" name="city" error={errors.city}>
      <select {...fieldAria("city", errors.city)} autoComplete="address-level2" value={taste.city} onChange={(e) => setTaste({ ...taste, city: e.target.value as City })}>
        {SUPPORTED_CITIES.map((city) => <option key={city} value={city}>{city}</option>)}
      </select>
    </InputField>
    <InputField label="Delivery address" name="address" error={errors.address}>
      <input {...fieldAria("address", errors.address)} autoComplete="street-address" value={taste.address} onChange={(e) => setTaste({ ...taste, address: e.target.value })} placeholder="House, street and neighbourhood" required minLength={3} maxLength={200} />
    </InputField>
    <fieldset className="auth-choice-group" aria-describedby={errors.diet ? "auth-diet-error" : undefined}>
      <legend>Saved diet</legend>
      <div className="auth-pills auth-diet-pills">
        {DIET_VALUES.map((diet) => <label className="auth-choice-pill" key={diet}>
          <input className="sr-only" type="radio" name="diet" value={diet} checked={taste.diet === diet} onChange={() => setTaste({ ...taste, diet })}/>
          <span aria-hidden="true" className="auth-choice-indicator">{taste.diet === diet ? "✓" : "○"}</span>{DIET_LABELS[diet]}
        </label>)}
      </div>
      {errors.diet && <p id="auth-diet-error" className="auth-field-error">{errors.diet}</p>}
    </fieldset>
    <fieldset className="auth-choice-group" aria-describedby="auth-allergen-info">
      <legend>Any food allergies?</legend>
      <p className="auth-field-helper">Select all that apply, or leave unchecked if you have no listed allergens to exclude.</p>
      <div className="auth-pills">
        {CANONICAL_ALLERGENS.map((allergen) => <label className="auth-choice-pill" key={allergen}>
          <input className="sr-only" type="checkbox" name="allergens" value={allergen} checked={taste.allergens.includes(allergen)} onChange={() => setTaste({ ...taste, allergens: toggleAllergen(taste.allergens, allergen) })}/>
          <span className="auth-choice-indicator" aria-hidden="true">{taste.allergens.includes(allergen) ? "✓" : "+"}</span>{ALLERGEN_LABELS[allergen]}
        </label>)}
      </div>
      <p className="auth-allergen-info" id="auth-allergen-info"><span aria-hidden="true">ⓘ</span> Checks use the catalogue’s listed allergens, not a guarantee against cross-contact.</p>
      {errors.allergens && <p className="auth-field-error">{errors.allergens}</p>}
    </fieldset>
    <InputField label="Maximum order budget (₹)" name="budget" error={errors.budget}>
      <input {...fieldAria("budget", errors.budget)} type="number" inputMode="numeric" min={1} max={100000} step={1} value={taste.budget} onChange={(e) => setTaste({ ...taste, budget: e.target.value })} required />
      <div className="auth-pills auth-budget-pills" aria-label="Budget presets">
        {BUDGET_PRESETS.map((amount) => <button key={amount} type="button" aria-pressed={Number(taste.budget) === amount} onClick={() => setTaste({ ...taste, budget: String(amount) })}>₹{amount.toLocaleString("en-IN")}</button>)}
      </div>
    </InputField>
  </>;
}

export function AuthPage({ brand, error, busy, onAuth, onClearError, onEvaluation, onShowcase }: {
  brand: ReactNode; error: string | null; busy: boolean;
  onAuth: (submission: AuthSubmission) => Promise<void>; onClearError: () => void;
  onEvaluation: () => Promise<void>; onShowcase: () => void;
}) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [step, setStep] = useState<1 | 2>(1);
  const [account, setAccount] = useState<AccountDraft>({ ...DEFAULT_ACCOUNT });
  const [taste, setTaste] = useState<TasteDraft>({ ...DEFAULT_TASTE, allergens: [] });
  const [login, setLogin] = useState<LoginDraft>({ email: "", password: "" });
  const [errors, setErrors] = useState<AuthErrors>({});
  const [pending, setPending] = useState<"auth" | "evaluation" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    heading.current?.focus();
  }, [mode, step]);

  function selectMode(next: "login" | "signup") {
    if (busy || pending || next === mode) return;
    setMode(next); setErrors({}); onClearError();
  }
  function editAccount(key: keyof AccountDraft, value: string) {
    setAccount((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  }
  function editLogin(key: keyof LoginDraft, value: string) {
    setLogin((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  }
  function editTaste(next: TasteDraft) {
    setTaste(next); setErrors((current) => {
      const updated = { ...current };
      for (const key of Object.keys(next) as Array<keyof TasteDraft>) if (next[key] !== taste[key]) delete updated[key];
      return updated;
    });
  }
  function reportErrors(next: AuthErrors) {
    setErrors(next);
    const key = Object.keys(next)[0];
    if (key) requestAnimationFrame(() => document.getElementById(`auth-${key}`)?.focus());
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pending) return;
    onClearError();
    const decision = decideAuthAction(mode, step, account, taste, login);
    if (decision.kind === "invalid") {
      setStep(decision.step); reportErrors(decision.errors); return;
    }
    if (decision.kind === "advance") {
      setErrors({}); setStep(2); return;
    }
    setErrors({});
    setPending("auth");
    try { await onAuth(decision.submission); }
    finally { setPending(null); }
  }
  async function evaluate() {
    if (busy || pending) return;
    setErrors({}); setPending("evaluation");
    try { await onEvaluation(); } finally { setPending(null); }
  }
  const locked = busy || pending !== null;
  const isSignup = mode === "signup";
  const submitLabel = pending === "auth" ? (isSignup ? "Creating account…" : "Signing in…") : !isSignup ? "Sign in" : step === 1 ? "Continue to taste profile →" : "Create account";

  return <main className="auth-layout auth-redesigned">
    <AuthHero brand={brand}/>
    <div className="auth-content">
      <div className="auth-mobile-brand">{brand}</div>
      <div className="auth-card">
        <div className="auth-tabs" aria-label="Authentication mode">
          <button type="button" aria-pressed={!isSignup} disabled={locked} onClick={() => selectMode("login")}>Sign in</button>
          <button type="button" aria-pressed={isSignup} disabled={locked} onClick={() => selectMode("signup")}>Create account</button>
        </div>
        {isSignup && <div className="auth-progress">
          <div><span>Step {step} of 2</span><strong>{step === 1 ? "Your account" : "Taste & safety profile"}</strong></div>
          <progress aria-label="Signup progress" value={step} max={2}/>
        </div>}
        <div className="auth-section-heading">
          <h1 ref={heading} tabIndex={-1}>{!isSignup ? "Welcome back" : step === 1 ? "Create your account" : "Make it yours"}</h1>
          <p>{!isSignup ? "Your next favourite meal is waiting." : step === 1 ? "Let’s start with your account details." : "Set the preferences Genie must respect when ordering."}</p>
        </div>
        {(error || Object.keys(errors).some((key) => Boolean(errors[key as keyof AuthErrors]))) && <div role="alert" className="auth-validation-banner">{error || "Please review the highlighted fields."}</div>}
        <form className="auth-form" noValidate onSubmit={(event) => void submit(event)} key={mode}>
          <fieldset disabled={locked} className="auth-form-fields">
            <div key={isSignup ? step : "login"} className="auth-step-fields">
              {isSignup && step === 2 ? <TasteFields taste={taste} setTaste={editTaste} errors={errors}/> : <>
                {isSignup && <InputField name="display_name" label="Full name" error={errors.display_name}>
                  <input {...fieldAria("display_name", errors.display_name)} autoComplete="name" value={account.display_name} onChange={(e) => editAccount("display_name", e.target.value)} placeholder="Your full name" maxLength={80} required/>
                </InputField>}
                <InputField name="email" label="Email address" error={errors.email}>
                  <input {...fieldAria("email", errors.email)} type="email" autoComplete="email" value={isSignup ? account.email : login.email} onChange={(e) => isSignup ? editAccount("email", e.target.value) : editLogin("email", e.target.value)} placeholder="you@example.com" required/>
                </InputField>
                <PasswordField key={mode} signup={isSignup} value={isSignup ? account.password : login.password} error={errors.password} onChange={(value) => isSignup ? editAccount("password", value) : editLogin("password", value)}/>
              </>}
            </div>
            <div className={`auth-submit-row ${isSignup && step === 2 ? "auth-submit-with-back" : ""}`}>
              {isSignup && step === 2 && <button type="button" className="auth-back" onClick={() => { setStep(1); setErrors({}); onClearError(); }}>← Back</button>}
              <button type="submit" disabled={locked} className="auth-primary">{pending === "auth" && <span className="spinner" aria-hidden="true"/>}{submitLabel}</button>
            </div>
          </fieldset>
        </form>
        <div className="auth-evaluation">
          <div><button type="button" disabled={locked} onClick={() => void evaluate()}>{pending === "evaluation" ? "Starting session…" : "Start an evaluation session"}</button><button type="button" disabled={locked} onClick={onShowcase}>View evaluation showcase</button></div>
          <p>Creates a fresh isolated user on this server, locally or on the deployed app.</p>
        </div>
      </div>
    </div>
  </main>;
}
