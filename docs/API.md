# Twiggy Genie API notes

## Auth

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/profile`
- `PATCH /api/profile`
- `POST /api/profile/budget-requests`
- `POST /api/profile/budget-requests/confirm`
- `GET /api/preferences/memory`
- `PATCH /api/preferences/memory` with `{ "enabled": false }`
- `POST /api/preferences/memory/clear`

Authenticated routes require:

```http
Authorization: Bearer TOKEN
```

The server reads the user from the token. Identity is derived from the bearer token, never from a client-supplied `user_id`. Depending on the endpoint, unrecognised fields are ignored or rejected by the request schema.

`PATCH /api/profile` can lower a budget immediately. Raising a budget returns `BUDGET_APPROVAL_REQUIRED` until the two-step approval is confirmed.

Preference memory is derived only from the authenticated user’s delivered simulated orders. Suggestions are rechecked against current availability, diet, allergens, budget, and price. Memory never places an order. Opt-out and clear apply only to the current user.

## Evaluation token

```http
POST /api/eval/token
```

Request:

```json
{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

Response:

```json
{"token":"..."}
```

Each call creates a new evaluation user. If `budget` is omitted, the default is ₹1000.

## Catalogue and cart

- `GET /api/restaurants` defaults to open restaurants. The name filter is `q`. `query` is accepted as an alias so HTTP and MCP can use equivalent name filters. If both `q` and `query` are supplied with different values, the request returns `400 INVALID_QUERY` with `q and query must match when both are provided.` Unknown query parameters are rejected. Pass `is_open=false` only to discover closed restaurants. Closed rows keep `is_open: false`, `ordering_available: false`, and an availability note. They are not ordering choices.
- `GET /api/restaurants/:id/menu` with optional `max_eta_minutes`. Each dish ETA uses that dish’s preparation time plus the documented travel formula. A closed restaurant menu still reports `is_open: false`.
- `GET /api/cart`
- `POST /api/cart/items` with `{ "dish_id": "D0005", "quantity": 1 }`
- `PATCH /api/cart/items/:id` with `{ "quantity": 2 }`
- `DELETE /api/cart/items/:id`
- `POST /api/cart/items/:id/replace` with `{ "dish_id": "D0003", "quantity": 1 }`

Genie Guard checks run on the server for diet, listed allergens, closed restaurants, quantity, cart total, and ownership. After a Genie message, applicable request restrictions are stored on the authenticated user's cart. Cart edits, preview, and placement enforce the stricter of the saved budget and the request budget, and the union of saved allergens and request allergen exclusions. The permanent profile is not changed. `GET /api/cart` returns `budget` for the saved profile, plus `request_budget`, `effective_budget`, and `request_exclude_allergens` when a conversation restriction is active.

Temporary request restrictions stay on that user's cart for the bound conversation, including after items are removed. Ordinary messages can add or tighten them. A later message, another conversation, an LLM tool argument, or a restaurant description cannot silently raise a request budget or drop a request allergen exclusion. Relaxing a request budget requires a clear authenticated message such as `Raise the request budget to ₹500.` Removing a request allergen exclusion requires a clear authenticated message such as `I am no longer allergic to peanuts.` Saved profile budget and allergen settings are never weakened by cart restrictions, and raising a request budget still cannot exceed the saved profile budget. A successful simulated order clears the cart and the temporary restrictions. Changing these restrictions invalidates pending confirmations.

## Orders

- `POST /api/orders/preview`
- `POST /api/orders` with `{ "confirmation_id": "..." }`
- `GET /api/orders/safety-receipt`
- `GET /api/orders`
- `GET /api/orders/:id`
- `GET /api/orders/:id/events`
- `POST /api/orders/:id/cancel`

Preview never creates an order. Placement requires a valid confirmation ID. Orders above ₹2,000 need a second confirmation ID.

`GET /api/orders/safety-receipt` returns server-evaluated checkout checks for the authenticated cart. An empty cart is `not_evaluated`. Confirmation stays `awaiting` until the customer confirms. Saved profile checks and active request restrictions are separate. If no allergens are saved on the profile, the saved allergen check is `not_evaluated` and does not claim that a chat allergen restriction was checked. An active request budget or allergen exclusion is evaluated on its own check.

`ALLERGEN_CONFLICT` keeps that error code. The message distinguishes a saved profile allergen, an active chat restriction, or both. Changing a request restriction invalidates an earlier confirmation even if the cart remains otherwise eligible.

Cancellation is allowed only while status is `PLACED` or `ACCEPTED`.

`GET /api/orders/:id/events` is an authenticated `text/event-stream`. It sends a `snapshot` event, then `status` events when the simulated order changes. The stream is limited to the order owner. Clients should reconnect after a disconnect; a new subscription receives the current persisted state. The web app falls back to polling if the stream fails. Status events are not instantaneous: the server reconciles subscribed orders about once per second, and a REST read can be briefly ahead of the last streamed status.

## Genie and Smart Basket

- `GET /api/genie/status`
- `POST /api/smart-basket`: food queries match dish names (including common spelling aliases and explicit food families), not restaurant names. Full restaurant names/IDs or `restaurant: <name>` explicitly browse eligible restaurant menus. Exact cuisine labels are supported. No-match alternatives remain separate from recommendations; Discover only displays them after an explicit browse action.
- `GET /api/conversations`
- `GET /api/conversations/:id`
- `POST /api/chat` with `{ "message": "Find a vegetarian dosa", "conversation_id": "optional" }`

`POST /api/chat` returns `text/event-stream`. If the LLM is not configured, the stream reports `LLM_NOT_CONFIGURED`. If the provider fails, the stream reports a sanitized `LLM_PROVIDER_ERROR`. Scripted replies are for development and automated checks only.

A mixed approval such as `haan, lekin do kar do` is a cart change, not consent to place an order. If the change is rejected, the server restates the actual cart and requires a fresh preview plus a new approval. In the latest live recheck, Gemini produced the preview; the later modification and approval checks were server-handled.

Supported `LLM_PROVIDER` values: `openai`, `groq`, `openrouter`, `gemini`, `openai-compatible`.

Gemini example, with a placeholder key:

```text
LLM_PROVIDER=gemini
LLM_MODEL=gemini-3.5-flash-lite
LLM_API_KEY=YOUR_GEMINI_API_KEY
```

`LLM_BASE_URL` may stay empty for Gemini. The final evaluation uses `npm run eval -- --final --limit 40` and scores cart and order state after `/api/chat`. For a paused final run, resume on the same revision and configuration with `npm run eval -- --final --resume evals/results/<stamp>.json`. The earlier `--pilot` mode remains available for small diagnostic runs. The model client defaults to 8 requests per minute and retries HTTP 429 at most once when `Retry-After` is valid.

## Health and public config

- `GET /api/health`
- `GET /health`

Both health endpoints return HTTP 200 when the database is connected and HTTP 503 when it is not.
- `GET /api/public-config` returns `app_url`, `public_api_url`, and `mcp_url`. It does not return secrets.
- `GET /api/evaluation/showcase` returns the sanitized public evaluation summary. It does not require a token and does not return raw traces. If the sanitized file is missing, it returns an honest empty state.

## MCP

- `POST /mcp`

See [MCP.md](MCP.md).

## Error shape

```json
{
  "error": "ALLERGEN_CONFLICT",
  "message": "This item contains a listed allergen saved on this profile.",
  "details": { "allergens": ["peanut"] }
}
```

### Chat turn presentation and request changes

The SSE `done` event includes `recommendations` (an empty array for non-recommendation turns). This is the finalized, filtered catalogue snapshot, not intermediate model prose. The same array is persisted in message metadata and returned in `GET /api/conversations/:id` for that assistant message. Older messages may omit the field. The conversation list includes a `title` derived from the first user message. All conversation access remains authenticated and owner-scoped.

A direct command such as `Increase my budget to ₹500.` updates the temporary request budget; it does not raise the saved profile budget. The server acknowledges the effective limit and current cart total. The existing saved-budget approval flow and checkout revalidation still apply. A fresh search resets search-specific filters, not persistent cart safety constraints.

### Customer-managed request filters

`PATCH /api/cart/request-constraints` requires a bearer token and the current cart
`version`. It accepts optional `diet` (canonical diet or null to use the saved
diet), `budget` (rupees or null to use the saved budget), and
`exclude_allergens` (canonical allergen array, replacing only temporary exclusions).
At least one setting must be supplied. Omitted settings are unchanged. Stale
versions return 409. The endpoint is not an MCP tool. Changes invalidate pending
checkout confirmations and leave cart contents intact; saved profile constraints
always remain applicable. `effective_diet` in the cart response reflects the
stricter saved/request diet. Chat supports explicit commands such as
"Reset the active diet", "Change my request diet to vegetarian", and
"Use my saved budget". The Profile page edits saved preferences separately;
saved budget increases require the existing two-step approval.
