# Architecture

Twiggy Genie is a TypeScript monorepo:

- `apps/web` — Vite React product workspace: chat, Discover, cart, Safety Receipt, orders, profile, Genie Connect, and the evaluation showcase
- `apps/server` — Express REST API, MCP Streamable HTTP server, and Genie orchestrator
- `packages/shared` — cities, diet/allergen aliases, money, ETA helpers
- `packages/contracts` — Zod request/response schemas
- `packages/database` — Drizzle schema, migrations, dataset validation, seed

PostgreSQL is the source of truth for catalogue, users, carts, confirmations, orders, and conversations.

## System diagram

```mermaid
flowchart TD
    Web["React web app"] --> API["Express REST / SSE"]
    API --> Genie["Genie orchestrator"]
    Genie <--> LLM["Model provider"]
    Genie --> MCP["Authenticated MCP"]
    External["External MCP client"] --> MCP
    API --> Commerce["Commerce services + Genie Guard"]
    MCP --> Commerce
    Commerce --> DB[("PostgreSQL / Neon")]
```

The Vite frontend, REST routes, SSE endpoints and MCP transport share one public HTTPS origin on Render. The model never connects directly to the database.

## Data model

| Tables | Role |
| --- | --- |
| `users`, `auth_tokens` | User identity and authenticated bearer sessions |
| `user_preferences`, `addresses` | Saved restrictions, budget and delivery location |
| `restaurants`, `dishes` | Original catalogue IDs; dish belongs to restaurant |
| `carts`, `cart_items` | Owner-scoped active cart, exact dish IDs, quantities, version and request restrictions |
| `order_confirmations`, `budget_approvals` | Short-lived, user-bound checkout and saved-budget approval stages |
| `orders`, `order_items`, `order_status_history` | Simulated order, immutable item/price snapshots and status timestamps |
| `conversations`, `messages` | Owner-scoped chat state and structured recommendation metadata |
| `audit_events` | Audit records of commerce actions |

A user owns preferences, addresses, cart and orders. Each cart item references a dish; a cart is restricted to one restaurant. An order retains its own item/price snapshot so later catalogue changes do not silently rewrite order history. Memory is derived from delivered orders, subject to the user's memory controls and current safety checks.

## Trust boundary

The AI proposes. The commerce engine validates. The customer authorizes.

REST routes and MCP tools call the same server modules:

- auth and profile
- Genie Guard
- cart
- menu and restaurant search
- Smart Basket ranking
- order preview, placement, tracking, and cancellation

Genie does not write cart or order rows directly. It uses an authenticated MCP client against `/mcp` with the user's bearer token.

Clients cannot override identity, catalogue prices, saved diet, or saved allergens.

## Checkout

`preview_order` validates the authenticated user's cart and issues a cryptographically random confirmation ID. Only a hash of that ID is stored.

The confirmation is bound to:

- user
- cart ID and version
- cart contents, quantities, catalogue prices, and restaurant availability
- validated total
- address fingerprint
- profile version
- expiry
- confirmation stage (`standard` or `high_value`)

Cart, address, profile, price, or availability changes invalidate unused confirmations. Placement rechecks diet, allergens, closed restaurants, budget, and totals.

`place_order` requires a valid unused confirmation. Missing, invalid, expired, stale, and cross-user IDs are rejected. Placement locks the confirmation and cart rows, writes order item and price snapshots, consumes the confirmation, and clears the cart in one transaction.

If the same user retries a confirmation that already created an order, the server returns that existing order instead of creating another one.

Orders above ₹2,000 use a second confirmation stage. The first placement attempt consumes the preview confirmation and returns a new high-value confirmation ID without creating an order.

Raising the saved budget is a separate authenticated two-step approval. A higher budget does not skip the ₹2,000 confirmation.

A confirmation ID proves that an authenticated client received a preview. It does not prove that a human approved the order. External MCP clients must obtain consent themselves.

## Genie agent

Genie keeps trusted conversation state separately from model text:

- status such as `AWAITING_CONFIRMATION`
- active constraints
- cart version
- pending preview and confirmation ID, stored server-side
- approval flags

The model may discover and call MCP tools, except `place_order`. The orchestrator calls `place_order` only after an authenticated user message or explicit UI approval of the current unchanged preview.

If the first food request is genuinely vague, such as “something nice”, the server asks one clarifying question and does not search. A request that already names a dish, cuisine, restaurant, spice level, budget, or ETA still goes to the catalogue tools. An explicit “spicy” request sets a minimum dish `spice_level` of 3, injects that filter into search and menu calls, and ranks remaining dishes by spice. Diet, allergens, total budget, and ETA stay hard constraints. Search also keeps scanning city restaurants until it finds dishes that meet those filters, instead of stopping at the first restaurant page.

Modified approvals such as “Yes, but make it two” are treated as cart changes. Pending approvals are cleared when the cart, constraints, profile, address, price, or availability change.

For totals above ₹2,000, Genie shows the high-value warning and waits for a second user approval before using the new confirmation ID.

Restaurant descriptions are omitted from MCP payloads. Tool results are wrapped as untrusted data before they are returned to the model.

If `LLM_PROVIDER`, `LLM_MODEL`, or `LLM_API_KEY` is missing, Genie reports that configuration is missing and does not pretend a model ran.

Genie talks to models through an OpenAI-compatible chat-completions client. Supported providers are `openai`, `groq`, `openrouter`, `gemini`, and `openai-compatible`. Gemini uses `https://generativelanguage.googleapis.com/v1beta/openai`.

For Gemini and other providers that return extra tool-call metadata, the client:

- preserves `tool_calls[].extra_content`, including `google.thought_signature`, exactly as returned
- replays that metadata on the next request
- sends tool results with both `tool_call_id` and the tool `name`
- assembles streamed tool-call fragments by index or id
- returns `LLM_TOOL_CALL_AMBIGUOUS` if multiple streamed calls cannot be distinguished, instead of merging them

These provider details do not change the approval gates. `place_order` stays unavailable to the model until the authenticated user approves the current preview. High-value orders still need a second approval.

## Smart Basket

Smart Basket applies hard constraints first: city, open restaurants, saved diet, listed allergens, budget, requested ETA, and explicit filters.

It then ranks remaining dishes with a documented formula:

- 35% intent relevance
- 20% rating
- 20% ETA convenience
- 15% spice match
- 10% budget efficiency

Ties break by dish ID. Weights can be overridden with `SMART_BASKET_WEIGHT_*` environment variables.

If no exact match exists, Smart Basket says so and does not relax diet or allergen restrictions.

## Order simulator

Orders move through:

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`

`CANCELLED` is a separate terminal state. Cancellation is allowed only in `PLACED` or `ACCEPTED`.

Status is reconciled from persisted timestamps and configurable demo delays, then written to order status history. Delivery ETA is calculated separately from restaurant preparation time and distance.

Authenticated clients can subscribe to `GET /api/orders/:id/events`. The stream requires a bearer token, checks order ownership, sends the current simulated snapshot, and then pushes later status changes. Disconnects remove the subscriber. A reconnect receives a fresh snapshot from persisted order state, including after a server restart. The web Orders page falls back to polling `GET /api/orders/:id` if the live connection fails.

Status changes are not pushed at the exact simulator threshold. The SSE hub reconciles subscribed orders about once per second. A REST read can reconcile immediately, so a server read can be briefly ahead of the status currently shown in the browser.

## MCP

`/mcp` uses the official MCP SDK Streamable HTTP transport in stateless mode. Authentication is checked on every request. Session IDs are not used as credentials.

## Seed behaviour

`npm run db:seed` upserts restaurants and dishes by original ID. It does not delete users, carts, confirmations, orders, or conversations, and it does not rewrite stored order snapshots.

Existing cart lines still point at dish IDs. Later preview or placement re-reads current catalogue prices and `is_open`. If a reseed changes a price or closes a restaurant, a pending confirmation can become stale and checkout can fail until the cart is reviewed again.

## Safety Receipt, Connect, and evaluation

The Safety Receipt is built on the server from the current cart, saved profile, active request restrictions, restaurant, address, and confirmation state. Empty carts are `not_evaluated`. Saved allergen and budget checks are separate from request restriction checks, so an empty saved allergen list cannot be shown as a passed chat restriction. The web workspace reads that receipt and the live cart from the API.

Genie conversation restrictions that apply to ordering are copied onto the authenticated user's cart. Cart, MCP, preview, and placement use the stricter applicable budget and the union of saved and request allergen exclusions. An `ALLERGEN_CONFLICT` message says whether the conflict is from the saved profile, the active chat restriction, or both. The permanent profile is not rewritten. Temporary restrictions remain on the cart after items are removed. Later messages and conversations can add or tighten them. The user can explicitly edit active filters without silently changing saved preferences. Raising a request budget or removing a request allergen exclusion requires an explicit authenticated action. LLM tool arguments and restaurant descriptions cannot change these cart restrictions. A successful simulated order clears the cart and the temporary restrictions.

Genie Connect documents the configured public MCP endpoint, public evaluation-token endpoint, bearer-token auth, required tools, and Inspector setup. Local development instructions stay in a separate section. It is not a full OAuth integration.

The evaluation harness reads `data/intents.json`, creates a fresh `/api/eval/token` user for each case, and scores authoritative cart and order state after real `/api/chat` turns. Strict expected-field results are stored separately from availability-aware notes, labelled spice and ETA request checks, and outcome categories: passed, behavior failed, blocked by provider quota, execution error, and not run. HTTP 429 pauses the run and writes partial results that `--resume` can continue.

## Hinglish and approval

Genie accepts English, Hindi, and Hinglish. Server parsers extract budget, ETA, spice, quantity, and allergen refusals from phrases such as `ke andar`, `teekha`, `kam teekha`, `do kar do`, and `bilkul nahi`. Those constraints are injected into catalogue tools. Approval still requires a clear affirmative after a valid preview. Negative or modified replies such as `nahi, ruko` or `haan, lekin do kar do` do not place an order. If a requested quantity change is rejected, the server restates the unchanged cart, explains the rejection, and requires a fresh preview plus a new approval. The live recheck used Gemini only for the Idli Sambar preview; the later modification and approval checks were server-handled. High-value orders still need a second confirmation.

## Preference memory

Preference memory is derived only from the authenticated user’s delivered simulated orders. It can suggest a previously ordered dish or cuisine after rechecking current restaurant availability, diet, allergens, budget, and price. It never adds an item or places an order by itself. Users can opt out or clear memory. One user cannot read another user’s memory.

## Evaluation showcase

`GET /api/evaluation/showcase` is a public read-only endpoint. It loads the committed sanitized file `evals/showcase-summary.json`. The final summary contains 40 completed live cases, 39 strict passes (97.5%), one strict failure, zero recorded persisted constraint violations, and unavailable token usage/cost. It records the clean evaluator checkout, not an independently attested server build. Earlier 25-case mixed-revision results are historical. Raw traces stay gitignored and are not copied into the Docker image. If the sanitized file is missing, the endpoint returns an honest empty state.

## Trade-offs and limitations

- **One service, shared commerce engine:** simple deployment and consistent REST/MCP policy enforcement; a provider outage or cold start affects the same service. Catalogue browsing and deterministic checkout do not require a model.
- **PostgreSQL with transactions:** durable user/cart/order state and atomic placement; requires a database connection and migration discipline.
- **MCP bearer auth:** straightforward judge and service integration; not OAuth. External MCP clients are responsible for obtaining human consent before invoking placement. Preview IDs are not proof of human consent.
- **Grounded catalogue over unverified claims:** no fabricated dish, nutrition or guaranteed allergen safety. No-match behavior may reduce strict task score when an expected dish does not exist.
- **Simulation over real commerce:** no payments or real delivery; ETA is preparation plus simulated travel. SSE/polling show simulated status, not a courier's real-time position.
- **Live model and evaluation:** provider limits and latency remain; usage/cost unavailable when incomplete. The scripted provider is only for automated checks. Public deployment does not constitute a full security audit.

## Voice input

The web composer uses browser speech recognition where supported (English India or Hindi India). The browser may process audio through its speech service. The app inserts only reviewed final text into the editable draft; Send uses the existing authenticated chat path and all checkout rules remain unchanged. There is no new audio endpoint or automatic voice approval. Recognition requests stop after a final utterance; completion, explicit cancellation, page hiding and unmount request release of the browser recognizer. The author tested voice locally. Browser support and mixed-language recognition vary; actual production microphone release was not independently verified.
