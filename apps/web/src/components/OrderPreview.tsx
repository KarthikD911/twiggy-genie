import type { Preview } from "../types";
import { money, SimulatedEta } from "./CartPanel";
import { TrustShield } from "./TrustShield";

export function PreviewCard({ preview, highValueStage, busy, onConfirm, onEdit, onCancel }: {
  preview: Preview; highValueStage: boolean; busy: boolean;
  onConfirm: () => void; onEdit: () => void; onCancel: () => void;
}) {
  return (
    <section className="order-preview order-preview-polished" aria-label="Order preview">
      <div className="preview-heading">
        <div><span className="simulation-badge">Simulated order</span><h2>Review your order</h2>
          <p>{preview.restaurant?.name ?? "Restaurant"} · Approval required</p></div>
        <div className="preview-total"><span>Total</span><strong>{money(preview.total)}</strong></div>
      </div>
      <ul className="preview-items">
        {preview.items.map((item) => <li key={item.dish_id}><span>{item.quantity} × {item.name}</span><strong>{money(item.line_total)}</strong></li>)}
      </ul>
      <div className="preview-delivery">
        <div><strong>Delivery address</strong><p>{[preview.address?.address, preview.address?.city].filter(Boolean).join(", ") || "Address unavailable"}</p></div>
        <SimulatedEta minutes={preview.delivery_eta_minutes} />
      </div>
      {preview.safety_receipt && <TrustShield receipt={preview.safety_receipt} />}
      {(preview.requires_additional_confirmation || highValueStage) && <p className="preview-warning" role="status">{preview.high_value_warning ?? "This order is above ₹2,000 and needs a second confirmation."}</p>}
      <div className="preview-actions">
        <button type="button" className="checkout-button" disabled={busy} onClick={onConfirm}>{highValueStage ? "Confirm high-value order" : "Confirm order"}</button>
        <button type="button" className="preview-secondary" disabled={busy} onClick={onEdit}>Edit cart</button>
        <button type="button" className="preview-secondary" disabled={busy} onClick={onCancel}>Cancel preview</button>
      </div>
      <p className="cart-muted">No real food will be delivered. Confirmation authorizes this simulated order.</p>
    </section>
  );
}
