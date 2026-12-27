import type { Cart, SafetyReceipt } from "../types";
import { TrustShield } from "./TrustShield";

export function money(value: number | null | undefined) {
  return value == null ? "—" : `₹${value}`;
}

export function canPreviewCart(cart: Cart | null, receipt: SafetyReceipt | null, busy: boolean): boolean {
  // Preserve the existing UI gate; the server always revalidates on preview.
  return !busy && Boolean(cart?.items.length && cart.budget_ok)
    && !receipt?.checks.some((check) => check.status === "failed");
}

export function cartItemCount(cart: Cart | null) {
  return cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
}

export function SimulatedEta({ minutes }: { minutes: number | undefined | null }) {
  return (
    <div className="eta-compact">
      <span aria-hidden="true" className="eta-clock">◷</span>
      <strong>{minutes == null ? "ETA unavailable" : `~${minutes} min`}</strong>
      <span className="simulation-badge">Simulated</span>
      <details className="eta-help"><summary aria-label="How the delivery estimate is calculated">ⓘ</summary>
        <p>Estimate from preparation time and the documented travel formula using your saved address. Not live traffic or real delivery.</p>
      </details>
    </div>
  );
}

export function CartPanel({ cart, receipt, busy, onQuantity, onPreview, onClose, closeLabel = "Collapse cart" }: {
  cart: Cart | null; receipt: SafetyReceipt | null; busy: boolean;
  onQuantity: (id: string, quantity: number) => void;
  onPreview: () => void; onClose?: () => void; closeLabel?: string;
}) {
  const count = cartItemCount(cart);
  const failure = receipt?.checks.some((check) => check.status === "failed");
  return (
    <div className="cart-panel cart-polished">
      <div className="cart-heading">
        <div><h2>Your cart</h2><p>{cart ? `${count} ${count === 1 ? "item" : "items"}` : "Not loaded"}</p></div>
        {onClose && <button type="button" className="cart-collapse" aria-label={closeLabel} title={closeLabel} onClick={onClose}>{closeLabel === "Collapse cart" ? "»" : "×"}</button>}
      </div>
      {!cart ? <p className="cart-muted">Cart not loaded. Refresh the workspace to check your cart.</p>
        : !cart.items.length ? <div className="cart-empty"><span aria-hidden="true">＋</span><strong>Your cart is empty</strong><p>Add a dish from Genie or Discover.</p></div> : null}
      {cart?.restaurant && <div className="cart-restaurant"><strong>{cart.restaurant.name}</strong><span className={cart.restaurant.is_open ? "check-passed trust-chip" : "check-failed trust-chip"}>{cart.restaurant.is_open ? "Open" : "Closed"}</span></div>}
      {cart?.items.map((item) => (
        <div key={item.id} className="cart-line">
          <div className="cart-item-heading"><strong>{item.name}</strong><strong>{money(item.line_total)}</strong></div>
          <p className="cart-muted">{money(item.unit_price)} each</p>
          <div className="cart-line-actions">
            <div className="quantity-stepper">
              <button type="button" className="quantity-control" aria-label={`Decrease ${item.name} quantity`} disabled={busy} onClick={() => onQuantity(item.id, item.quantity - 1)}>−</button>
              <span aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
              <button type="button" className="quantity-control" aria-label={`Increase ${item.name} quantity`} disabled={busy} onClick={() => onQuantity(item.id, item.quantity + 1)}>+</button>
            </div>
            <button type="button" className="cart-remove" disabled={busy} onClick={() => onQuantity(item.id, 0)}>Remove</button>
          </div>
        </div>
      ))}
      <div className="cart-totals">
        <p><span>Subtotal</span><span>{money(cart?.subtotal)}</span></p>
        <p><span>Fees</span><span>{money(cart?.fees)}</span></p>
        <p className="cart-total"><strong>Total</strong><strong>{money(cart?.total)}</strong></p>
        {cart?.delivery_eta_minutes != null && <SimulatedEta minutes={cart.delivery_eta_minutes} />}
      </div>
      {cart && <div className="cart-budget">
        {cart.effective_budget != null && cart.effective_budget > 0 && <div className="budget-meter">
          <div><strong>Active budget</strong><span>{money(cart.total)} / {money(cart.effective_budget)}</span></div>
          <progress aria-label="Active budget used" max={cart.effective_budget} value={Math.min(cart.total, cart.effective_budget)} className={cart.budget_ok ? "" : "over-budget"} />
        </div>}
        <p className="cart-muted">Saved limit: {cart.budget == null ? "No cap" : money(cart.budget)}{cart.request_budget != null ? ` · Request limit: ${money(cart.request_budget)}` : ""}</p>
        <p className={`budget-state ${cart.budget_ok ? "budget-ok" : "budget-exceeded"}`}>{cart.budget_ok ? "Within applicable budget" : "Over applicable budget"}</p>
        {!!cart.request_exclude_allergens?.length && <p className="cart-muted">Request exclusions: {cart.request_exclude_allergens.map((item) => item.replaceAll("_", " ")).join(", ")}</p>}
      </div>}
      <TrustShield receipt={receipt} cart={cart} />
      <div className="cart-checkout">
        <button type="button" className="checkout-button" disabled={!canPreviewCart(cart, receipt, busy)} onClick={onPreview}>Preview order <span aria-hidden="true">→</span></button>
        {cart?.items.length && !cart.budget_ok ? <p className="trust-warning">Edit your cart or explicitly change the request budget before previewing.</p> : null}
        {cart?.items.length && cart.budget_ok && failure ? <p className="trust-warning">Review failed Safety Receipt checks before previewing.</p> : null}
        <p className="cart-muted">Review first. Nothing is placed until you approve.</p>
      </div>
    </div>
  );
}
