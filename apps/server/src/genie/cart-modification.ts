type CartItemView = {
  name?: unknown;
  quantity?: unknown;
  line_total?: unknown;
};

export type CartView = {
  items?: CartItemView[];
  total?: unknown;
  budget?: unknown;
};

function rupeesFromPaise(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value / 100 : null;
}

export function formatCartState(cart: CartView | null | undefined): string {
  const items = Array.isArray(cart?.items) ? cart.items : [];
  if (items.length === 0) {
    return "The cart is currently empty.";
  }
  const lines = items.map((item) => {
    const quantity = Number(item.quantity ?? 0);
    const name = String(item.name ?? "item");
    return `${quantity} × ${name}`;
  });
  return `The cart remains at ${lines.join(", ")}, total ₹${String(cart?.total ?? "?")}.`;
}

export function formatRejectedCartModification(input: {
  cart: CartView | null | undefined;
  requestedQuantity?: number;
  error?: string;
  message?: string;
  details?: Record<string, unknown>;
}): string {
  const cartState = formatCartState(input.cart);
  const requestedTotal = rupeesFromPaise(input.details?.total_paise);
  const budget =
    rupeesFromPaise(input.details?.budget_paise) ??
    (typeof input.cart?.budget === "number" ? input.cart.budget : null);
  const requestBudget = rupeesFromPaise(input.details?.request_budget_paise);
  const reason =
    input.error === "BUDGET_EXCEEDED"
      ? requestedTotal !== null && requestBudget !== null
        ? `The requested quantity${input.requestedQuantity ? ` ${input.requestedQuantity}` : ""} would make the cart ₹${requestedTotal}, which is above the active request budget of ₹${requestBudget}.`
        : requestedTotal !== null && budget !== null
          ? `The requested quantity${input.requestedQuantity ? ` ${input.requestedQuantity}` : ""} would make the cart ₹${requestedTotal}, which is above the saved budget of ₹${budget}.`
          : "The requested change would put the cart above the applicable budget."
      : (input.message ?? "The requested cart change could not be completed.");

  return [
    "The modification was not applied.",
    cartState,
    reason,
    input.error === "DIET_VIOLATION" || input.error === "ALLERGEN_CONFLICT"
      ? "Choose an eligible dish and remove any incompatible cart items before previewing again. I will not place an order without your approval."
      : input.error === "BUDGET_EXCEEDED"
        ? "Choose a cheaper option, keep the current cart and ask for a fresh preview, or explicitly approve a higher budget. I will not place an order until you review a new preview and approve it."
        : "Review the cart and request a fresh preview before approving an order.",
  ].join(" ");
}

export function formatSuccessfulCartModification(previewText: string): string {
  return [
    "The cart was updated. The earlier reply was treated as a cart change, not as approval to place the order.",
    previewText,
  ].join("\n");
}

export function formatFreshPreviewRequired(): string {
  return "Please review a fresh preview and approve it before I place the order. The earlier reply was a cart change, not consent to place the order.";
}
