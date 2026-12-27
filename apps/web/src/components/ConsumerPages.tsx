import type { Cart, OrderView, PreferenceMemory, Profile } from "../types";
import { money } from "./CartPanel";

const STAGES = [
  ["PLACED", "Placed", "✓"],
  ["ACCEPTED", "Accepted", "▤"],
  ["PREPARING", "Preparing", "♨"],
  ["OUT_FOR_DELIVERY", "Out for delivery", "→"],
  ["DELIVERED", "Delivered", "✓"],
] as const;

export function orderStages(order: OrderView) {
  return STAGES.map(([status, label, icon]) => {
    const timestamp = order.history.find((entry) => entry.status === status)?.at;
    const reached = Boolean(timestamp) || order.status === status;
    return { status, label, icon, timestamp, reached, active: order.status === status && status !== "DELIVERED" };
  });
}

export function reorderPlan(order: OrderView) {
  const ids = new Set<string>();
  const items: { dish_id: string; quantity: number }[] = [];
  for (const item of order.items) {
    if (!item.dish_id?.trim() || ids.has(item.dish_id) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) return null;
    ids.add(item.dish_id);
    items.push({ dish_id: item.dish_id, quantity: item.quantity });
  }
  return items.length ? items : null;
}

export function budgetRecovery(cart: Cart | null, profile: Profile | null) {
  if (!cart || !profile || cart.request_budget == null || profile.budget == null) return null;
  const next = Math.min(800, profile.budget);
  return next > cart.request_budget ? next : null;
}

export function DiscoverRecovery({ query, filters, alternatives, note, budget, busy, onClear, onFilters, onBudget, onGenie }: {
  query: string; filters: string; alternatives: boolean; note: string | null; budget: number | null; busy: boolean;
  onClear: () => void; onFilters: () => void; onBudget: () => void; onGenie: () => void;
}) {
  return <section className="recovery-card" aria-label="Search alternatives">
    <div className="recovery-icon" aria-hidden="true">⌕</div>
    <div className="recovery-copy">
      <h2>{query ? `No exact match for “${query}”` : "No matching dishes"}</h2>
      <p>Search checked open restaurants and your active filters: <strong>{filters}</strong>.</p>
      {note && <details className="consumer-details"><summary>Why no exact match?</summary><p>{note}</p></details>}
      <p>{alternatives ? "Other eligible dishes are shown below." : "No unrelated dishes have been substituted. Browse other dishes or adjust your request filters. Saved protections still apply."}</p>
      <div className="consumer-actions">
        {query && <button type="button" className="consumer-secondary" disabled={busy} onClick={onClear}>Browse other eligible dishes</button>}
        <button type="button" className="consumer-secondary" disabled={busy} onClick={onFilters}>Review filters</button>
        {budget !== null && <button type="button" className="consumer-secondary" disabled={busy} onClick={onBudget}>Set request budget to {money(budget)}</button>}
        <button type="button" className="consumer-primary" disabled={busy} onClick={onGenie}>✦ Ask Genie for alternatives</button>
      </div>
    </div>
  </section>;
}

const timeLabel = (date: string) => new Date(date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function OrderCard({ order, tracking, busy, cart, onTrack, onCancel, onReorder }: {
  order: OrderView; tracking: boolean; busy: boolean; cart: Cart | null; onTrack: () => void; onCancel: () => void; onReorder: () => void;
}) {
  const stages = orderStages(order);
  const cancelled = order.history.find((entry) => entry.status === "CANCELLED");
  const placed = order.created_at ?? stages[0]?.timestamp;
  const status = order.status.toLowerCase().replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
  const unavailable = !reorderPlan(order) ? "Exact dish IDs are unavailable for this order." : !cart ? "Refresh your cart first." : cart.items.length ? "Empty your current cart before reordering." : null;
  return <article className="order-card consumer-order">
    <div className="order-heading">
      <div><h2>{order.restaurant.name}</h2>{placed && <p className="consumer-muted"><time dateTime={placed}>{new Date(placed).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time></p>}</div>
      <span className={`order-status status-${order.status.toLowerCase()}`}>{status}</span>
    </div>
    <ol className="delivery-steps" aria-label="Simulated order progress">
      {stages.map((stage) => <li key={stage.status} data-reached={stage.reached} data-active={stage.active} aria-current={stage.active ? "step" : undefined}>
        <span className="delivery-step-icon" aria-hidden="true">{stage.icon}</span>
        <strong>{stage.label}</strong>
        {stage.timestamp && <time dateTime={stage.timestamp}>{timeLabel(stage.timestamp)}</time>}
      </li>)}
    </ol>
    {order.status === "CANCELLED" && <p className="cancelled-note">Order cancelled{cancelled ? ` · ${timeLabel(cancelled.at)}` : ""}.</p>}
    <ul className="order-items">{order.items.map((item, index) => <li key={`${item.dish_id ?? "item"}-${index}`}><span>{item.quantity} × {item.name}</span><strong>{money(item.line_total)}</strong></li>)}</ul>
    <div className="order-total"><span className="consumer-muted">Original order total</span><strong>{money(order.total)}</strong></div>
    <div className="consumer-actions">
      <button type="button" className="consumer-primary" disabled={busy || Boolean(unavailable)} onClick={onReorder}>↻ Reorder</button>
      <button type="button" className="consumer-secondary" disabled={busy || tracking} onClick={onTrack}>{tracking ? "Tracking selected" : "Track this order"}</button>
      {["PLACED", "ACCEPTED"].includes(order.status) && <button type="button" className="consumer-text" disabled={busy} onClick={onCancel}>Cancel order</button>}
    </div>
    <p className="consumer-muted">{unavailable ?? "Reorder adds to your cart at current prices and checks. You still review and approve checkout."}</p>
    <details className="consumer-details"><summary>Simulation details</summary><p>{order.simulation_note} Original simulated ETA: {order.delivery_eta_minutes} min.</p></details>
  </article>;
}

export function MemoryVault({ memory, busy, onToggle, onClear }: { memory: PreferenceMemory | null; busy: boolean; onToggle: () => void; onClear: () => void }) {
  return <section className="taste-card memory-vault" aria-label="Preference memory">
    <div className="taste-heading">
      <div><h2>✦ Memory vault</h2><p className="consumer-muted">Your favorites, learned from delivered orders.</p></div>
      {memory ? <button type="button" className="memory-switch" role="switch" aria-label="Preference memory" aria-checked={memory.enabled} disabled={busy} onClick={onToggle}><span className="switch-track"><span /></span>{memory.enabled ? "On" : "Off"}</button> : <span className="consumer-muted">Unavailable</span>}
    </div>
    {!memory ? <p className="consumer-muted">Memory could not be loaded. Refresh your workspace to check its status.</p> : <>
      <p className="memory-count">{memory.completed_order_count} delivered {memory.completed_order_count === 1 ? "order" : "orders"} used</p>
      {memory.enabled && memory.suggestions.length > 0 ? <ul className="memory-items">{memory.suggestions.map((item) => <li key={item.dish_id}><strong>{item.name}</strong><span>{item.restaurant_name} · {money(item.price)}</span><small title={item.explanation}>From delivered orders</small></li>)}</ul> : <div className="memory-empty">{memory.enabled ? "No eligible usual-item suggestions yet." : "Memory is off. Genie won't use your past orders for suggestions."}</div>}
      {memory.enabled && memory.unavailable.length > 0 && <details className="consumer-details"><summary>{memory.unavailable.length} past {memory.unavailable.length === 1 ? "dish is" : "dishes are"} currently ineligible</summary><ul>{memory.unavailable.map((item) => <li key={item.dish_id}>{item.name} — {item.reason}</li>)}</ul></details>}
      <div className="consumer-actions">
        <button type="button" className="consumer-secondary" disabled={busy} onClick={onClear}>Clear learned memory</button>
      </div>
    </>}
    <details className="consumer-details"><summary>How memory works</summary><p>{memory?.data_used ?? "Memory uses only this account’s delivered simulated orders."} Turning it off stops suggestions; enabling it again can use earlier eligible orders. Clearing memory excludes older deliveries but preserves order history and your on/off setting. Memory never places an order.</p></details>
  </section>;
}
