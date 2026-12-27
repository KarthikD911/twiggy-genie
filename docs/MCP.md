# MCP server

Twiggy Genie exposes a real MCP server at:

```text
http://localhost:3001/mcp
```

In production, the demo endpoint is `https://twiggy-genie-mv4l.onrender.com/mcp`; for another deployment, use its configured public `MCP_BASE_URL`. `GET /api/public-config` returns the configured MCP URL.

Transport: Streamable HTTP, using the official `@modelcontextprotocol/sdk`.

Authentication: `Authorization: Bearer TOKEN` on every request. Tokens from signup, login, and `POST /api/eval/token` all work. A missing or invalid token returns `401 UNAUTHORIZED`.

This is a bearer-token integration for local and hosted judging and external clients. It is not a full production OAuth system.

## Connect MCP Inspector

1. Start the API: `npm run dev:server`
2. Create a token with signup, login, or:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

3. Start Inspector:

```bash
npx @modelcontextprotocol/inspector
```

4. In Inspector:
   - Transport: Streamable HTTP
   - URL: `http://localhost:3001/mcp`
   - Header: `Authorization` = `Bearer TOKEN`
5. Connect, list tools, and call a tool such as `view_cart`.

Do not paste tokens into chat, screenshots, or git.

Inspector usually runs at `http://localhost:6274`. The server allows that origin for local use.

## Required tools

- `search_restaurants`
- `get_menu`
- `add_to_cart`
- `view_cart`
- `preview_order`
- `place_order`
- `track_order`
- `cancel_order`

Extra cart tools for later multi-turn edits:

- `update_cart`
- `remove_from_cart`
- `replace_cart_item`

Each tool returns structured content:

```json
{ "ok": true, "data": {} }
```

or

```json
{ "ok": false, "error": "ALLERGEN_CONFLICT", "message": "...", "details": {} }
```

Failed calls set MCP `isError`. They are not rewritten as success.

Restaurant and dish descriptions are omitted from MCP results. A later public check retrieved `R041` without its stored description. That omission means the check does not show the model resisting an injected instruction it never received.

`search_restaurants` defaults to open restaurants for ordering. Passing `is_open: false` is closed-restaurant discovery only. Those results keep `is_open: false`, `ordering_available: false`, and an availability note. They are not ordering recommendations. Add-to-cart and checkout still reject closed restaurants.

## Confirmation stages

1. `preview_order` validates the current cart and returns an itemized preview plus a short-lived `confirmation_id`. Preview never creates an order.
2. `place_order` requires that confirmation ID.
3. If the total is above ₹2,000, the first valid `place_order` does **not** place the order. It returns `HIGH_VALUE_RECONFIRMATION_REQUIRED` and a fresh second-stage confirmation ID.
4. A second `place_order` with that new ID places the order after revalidation.

A confirmation ID proves that an authenticated client obtained a specific preview. It does **not** independently prove that a human said yes.

Genie keeps a separate explicit user-approval gate. A model tool call cannot place an order. External MCP clients must obtain the customer's consent themselves before calling `place_order`.

## Budget approval vs high-value confirmation

These are separate checks:

- The saved profile budget is a spending cap. Raising it requires `POST /api/profile/budget-requests` and then `POST /api/profile/budget-requests/confirm`. `PATCH /api/profile` cannot silently raise the budget.
- Orders above ₹2,000 still need the extra high-value confirmation, even if the saved budget is already higher than ₹2,000.

Example: a ₹2,058 cart needs both an approved budget of at least ₹2,058 and the second high-value confirmation.

## Cancellation policy

Simulated orders may be cancelled only while status is `PLACED` or `ACCEPTED`. After `PREPARING` begins, cancellation returns `ORDER_NOT_CANCELLABLE`.

Tracking and cancellation work only for the authenticated owner's orders.

Demo status timings are configurable with `ORDER_ACCEPTED_AFTER_SECONDS`, `ORDER_PREPARING_AFTER_SECONDS`, `ORDER_OUT_FOR_DELIVERY_AFTER_SECONDS`, and `ORDER_DELIVERED_AFTER_SECONDS`. Displayed delivery ETA is separate from this accelerated demo animation. Orders are simulated; no real food is delivered.
