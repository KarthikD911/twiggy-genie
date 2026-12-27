import type { Cart, Profile, Recommendation, ToolTrace } from "../types";
import { cardAddBlock, cardSwitchBlock, quickReplies, rememberedDish, traceSummary } from "../chat-presentation";
import { visibleOrderingRecommendations } from "../recommendations";
import { money } from "./CartPanel";

function foodCategory(name: string) {
  if (/\bdosa\b|uttapam/i.test(name)) return "dosa";
  if (/paneer/i.test(name)) return "paneer";
  if (/noodle|chow mein|hakka/i.test(name)) return "noodles";
  if (/biryani/i.test(name)) return "biryani";
  if (/chaat|pani puri|bhel/i.test(name)) return "chaat";
  if (/rasmalai/i.test(name)) return "dessert";
  return null;
}

const dietNames: Record<string, string> = { veg: "Vegetarian", nonveg: "Non-vegetarian", egg: "Contains egg" };

export function GenieDishCards({ items, cart, profile, busy, historical, onAdd, onQuantity, onSwitch }: {
  items: Recommendation[]; cart: Cart | null; profile: Profile | null; busy: boolean; historical: boolean;
  onAdd: (id: string) => void; onQuantity: (id: string, qty: number) => void; onSwitch: (item: Recommendation) => void;
}) {
  const visible = visibleOrderingRecommendations(items);
  return <div className="genie-dishes">
    <div className="genie-dish-heading"><strong>{historical ? "Earlier recommendations" : "Menu matches"}</strong><span>{historical ? "Saved snapshot" : "Catalogue · simulated ETA"}</span></div>
    {visible.map((item) => {
      const category = foodCategory(item.name);
      const inCart = cart?.items.find((row) => row.dish_id === item.dish_id);
      const blocked = cardAddBlock(item, cart, profile);
      const switching = blocked === "Your cart is from another restaurant.";
      const switchBlock = switching ? cardSwitchBlock(item, cart, profile) : null;
      const budgets = [cart?.effective_budget, cart?.budget, cart?.request_budget, profile?.budget].filter((value): value is number => value != null);
      const limit = budgets.length ? Math.min(...budgets) : null;
      const remembered = rememberedDish(item);
      return <article className="genie-dish" key={item.dish_id}>
        {category ? <div className={`genie-dish-photo food-image food-${category}`} role="img" aria-label={`Illustrative ${category} category photo, not the actual restaurant dish`}><span>Illustrative</span></div>
          : <div className="genie-dish-placeholder" aria-label="Dish photo unavailable"><span aria-hidden="true">✦</span><small>No photo</small></div>}
        <div className="genie-dish-info">
          <div className="genie-dish-top"><span className="restaurant-label">{item.restaurant_name}</span><span className="genie-dish-rating" aria-label={`Rating ${item.rating}`}>★ {item.rating}</span></div>
          <h3>{item.name}</h3>
          <div className="genie-dish-tags">
            <span className="genie-diet"><span aria-hidden="true" className={`diet-mark diet-${["veg","nonveg","egg"].includes(item.veg_type) ? item.veg_type : "unknown"}`}/>{dietNames[item.veg_type] ?? item.veg_type}</span>
            {item.jain_friendly && <span className="genie-match">Jain-friendly</span>}
            <span className="genie-match">Spice {item.spice_level}/5</span>
            {limit != null && item.price <= limit && <span className="genie-match">Price ≤ {money(limit)}</span>}
          </div>
          {remembered && <p className="genie-memory-badge" title={item.explanation}>↻ Remembered from past orders</p>}
          <p className="genie-allergens">Listed allergens: {item.allergens.map((a) => a.replaceAll("_", " ")).join(", ") || "none listed"}</p>
          <div className="genie-dish-bottom">
            <div><strong>{money(item.price)}</strong><small>~{item.delivery_eta_minutes} min · simulated</small></div>
            {inCart ? <div className="genie-stepper" aria-label={`Cart quantity for ${item.name}`}>
              <button type="button" disabled={busy} aria-label={`Decrease ${item.name} quantity`} onClick={() => onQuantity(inCart.id, inCart.quantity - 1)}>−</button>
              <span aria-live="polite">{inCart.quantity}</span>
              <button type="button" disabled={busy || Boolean(blocked) || inCart.quantity >= 20} aria-label={`Increase ${item.name} quantity`} onClick={() => onQuantity(inCart.id, inCart.quantity + 1)}>+</button>
            </div> : switching && !switchBlock ? <button type="button" className="genie-add" disabled={busy} onClick={() => onSwitch(item)}>Switch cart</button> : <button type="button" className="genie-add" disabled={busy || Boolean(blocked)} aria-label={`Add ${item.name} (₹${item.price}) to cart`} onClick={() => onAdd(item.dish_id)}>+ Add</button>}
          </div>
          {blocked && <p className="genie-dish-block">{switching ? switchBlock ?? "Different restaurant · replaces your current cart after confirmation." : blocked}</p>}
        </div>
      </article>;
    })}
    {historical && <p className="genie-turn-note">Saved menu details. Current prices, availability and restrictions are checked when adding.</p>}
  </div>;
}

export function QuickReplies({ content, busy, onReply }: { content: string; busy: boolean; onReply: (message: string) => void }) {
  const options = quickReplies(content);
  if (!options.length) return null;
  return <div className="genie-quick-replies" aria-label="Suggested replies">
    {options.map((option) => <button type="button" key={option.label} disabled={busy} onClick={() => onReply(option.message)}>{option.label} <span aria-hidden="true">↗</span></button>)}
  </div>;
}

export function InlineTrace({ events, live = false, interrupted = false, phase, hasCards = false }: {
  events?: ToolTrace[]; live?: boolean; interrupted?: boolean; phase?: string | null; hasCards?: boolean;
}) {
  const summary = traceSummary(events ?? []);
  if (!events?.length && !live) return events !== undefined
    ? <div className="genie-trace-note">No tool events emitted for this reply.</div>
    : hasCards ? <div className="genie-trace-note">Saved catalogue results · tool trace not retained</div> : null;
  return <details className="genie-inline-trace">
    <summary><span className={`trace-dot ${live ? "trace-live" : interrupted || summary.failed || summary.running ? "trace-warning" : ""}`} aria-hidden="true"/>
      <strong>{live ? phase ?? "Preparing your reply…" : interrupted ? "Tool activity · interrupted" : summary.label}</strong>
      <span className="trace-count">{summary.completed} completed{summary.failed ? ` · ${summary.failed} failed` : ""}{summary.running ? ` · ${summary.running} ${interrupted ? "unconfirmed" : "pending"}` : ""}</span>
    </summary>
    <div className="trace-body">
      <p>Actual events sent by the server. Input and result summaries may be redacted or truncated.</p>
      <ol>{events?.map((event, i) => <li className={`trace-event trace-${event.status}`} key={i}>
        <span className="trace-event-icon" aria-hidden="true">{event.status === "succeeded" ? "✓" : event.status === "failed" ? "!" : "○"}</span>
        <div><strong>{event.name}</strong><span className="trace-event-status"> · {event.status}{event.duration_ms != null ? ` · ${event.duration_ms} ms` : ""}</span>
          <p>{event.summary}</p>
          {event.input_summary && <div className="trace-payload"><strong>Input summary</strong><pre>{event.input_summary}</pre></div>}
          {event.result_summary && <div className="trace-payload"><strong>Result summary</strong><pre>{event.result_summary}</pre></div>}
          {event.error && <p className="trace-error">{event.error}</p>}
        </div>
      </li>)}</ol>
      {!events?.length && <p>Waiting for server events…</p>}
    </div>
  </details>;
}
