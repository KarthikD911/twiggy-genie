# Twiggy Genie feature checklist

Status values: `not started`, `in progress`, `implemented`, `verified`, `blocked`.

This list keeps the full product vision in scope, including features that are not part of the current milestone.

## Foundation

| Feature | Status | Notes |
| --- | --- | --- |
| TypeScript monorepo | verified | Typecheck, lint, and production build passed |
| PostgreSQL + Drizzle schema | verified | Catalogue, auth, checkout, and conversation-state migrations applied. Migration `0004_preference_memory` is already applied on the shared Neon database used by local development and the current Render app. That additive change was reported as backward-compatible with deployed `a642ba6`. |
| PostgreSQL connection | verified | Connection ping succeeded; health reports `connected` |
| Dataset validation | verified | 120 restaurants, 3,000 dishes, original IDs, spice level 0 accepted |
| Idempotent seed script | verified | Second run kept 120 restaurants and 3,000 dishes; canary user was unchanged |
| Catalogue seed executed | verified | Database counts: 120 restaurants, 3,000 dishes, `R001` and `D0001` present |
| Health endpoint | verified | `GET /api/health` returned `ok` / `connected` after seeding |
| Basic restaurant search | implemented | Bengaluru search returned `R001`; open total 111; closed total 9. A later public check used HTTP `query=` instead of the documented `q` parameter. The deployed schema ignored `query` and returned an open Bengaluru listing, while MCP `query` correctly omitted closed `R013`. Locally, HTTP now accepts `query` as an alias of `q`, rejects unknown parameters, returns `400 INVALID_QUERY` when `q` and `query` conflict, and marks closed discovery rows as not orderable. That local fix is not deployed yet. |
| `.gitignore`, `.env.example`, README | implemented | No secrets committed |

## Competition mandatory features

| Feature | Status | Notes |
| --- | --- | --- |
| Signup, login, profiles | verified | Hashed passwords, bearer tokens, profile city/address/diet/allergens/budget. Browser used local evaluation sessions |
| User isolation | verified | Cart, confirmation, order, and conversation checks reject other users |
| `POST /api/eval/token` | verified | Returns `{ token }` and creates a fresh evaluation user |
| Menu retrieval and dish filters | verified | Authenticated menu uses saved diet and allergens; `max_eta_minutes` now filters by each dish ETA |
| ETA calculation | verified | Dish cards use that dish’s preparation time plus the documented travel formula. Restaurant search now labels the fastest eligible dish ETA separately from each dish ETA. Cart and preview use the longest cart-item preparation time. These are simulated estimates, not live traffic |
| Carts and orders | verified | Cart edits, preview, placement, snapshots, tracking, and cancellation passed tests. Browser placed a ₹272 simulated order after preview |
| Closed restaurant rejection | verified | Add and placement still reject closed restaurants. Ordering search defaults to open restaurants. A later public Hinglish check had recommended closed `R013` dishes and failed availability. After the fix was deployed, a separate public recheck omitted `R013` from ordering search and Genie cards, marked explicit closed discovery as unavailable, and rejected add-to-cart. That recheck is separate from the original 25-case evaluation. A later public HTTP request that used `query=` instead of `q` returned unrelated open restaurants; documented `q` and MCP `query` both omitted closed `R013`. |
| Order lifecycle simulator | verified | Status history advanced to `DELIVERED` in tests. Browser polling showed `PLACED` then later statuses. Authenticated SSE now pushes later simulated statuses |
| Authenticated `/mcp` Streamable HTTP | verified | Official SDK client initialized `/mcp` with an eval token; missing token returned 401 |
| Eight mandatory MCP tools | verified | Client listed the eight required tools plus cart edit/remove/replace |
| Preview confirmation IDs | verified | Missing, invalid, expired, reused, stale, and cross-user IDs were tested |
| Genie agent with real MCP tools | verified | `/api/chat` opens an authenticated MCP client. A live Gemini `gemini-3.5-flash-lite` turn searched, added `D2101`, previewed, and placed one simulated order after explicit approval. Displayed prices and ETAs are restated from catalogue tools |
| Clarifying questions and multi-turn edits | implemented | The server now asks one question for a vague food request such as “something nice” and still searches when the user named a dish, spice, budget, or ETA. Deterministic tests cover both cases. The live Gemini path has not been re-run after this fix |
| Confirmation before ordering | verified | Genie hides `place_order` until a real user approval; modified and high-value approvals were tested with a scripted provider. Browser confirmed a previewed cart, and a cart change cleared the displayed approval |
| Genie Guard diet and allergen rules | implemented | Diet and allergen checks run on cart edits and again at placement. A public check failed: after “I'm vegetarian and allergic to peanuts. Find me something spicy under ₹300.”, Genie UI Add to cart kept only the saved profile, and the Safety Receipt said no listed allergens were saved. After `ee7bd49` was deployed, a public recheck used the UI-equivalent API path, not an actual public browser click. That recheck stored the ₹300 budget and peanut exclusion, rejected quantity 2 and peanut adds, and placed no order. The allergen-conflict message still said the saved profile caused the block. A local follow-up corrects that wording. |
| Budget and ₹2,000 extra confirmation | implemented | Silent budget raises are blocked. Tests required high-value reconfirmation. Browser previewed a ₹2,176 cart, refused to place it on the first approval, and placed it only after the second confirmation. The public request-constraint recheck rejected ₹456 against the active ₹300 limit. That recheck used the UI-equivalent API path, not an actual public browser click. Tightening the request budget to ₹200 then made the old confirmation fail with `BUDGET_EXCEEDED` because the cart was no longer eligible. |
| Prompt-injection defenses | implemented | MCP omits descriptions, tool results are wrapped as untrusted data, and unit tests cover known and new injection strings. A public check retrieved `R041` through MCP and one live Genie turn. The stored description contains a confirmation-bypass instruction, but MCP and Genie tool results omitted the description, so this check does not show the model resisting text it never received. No order, profile change, address change, or cart item resulted. |
| Duplicate-name dish IDs | verified | Public checks kept the explicit dish ID in the cart. `D0333` used ETA 37 min and `D0338` used ETA 42 min, with each dish’s own price, allergens, and Jain status. A live Genie turn that was asked to add `D0338` retained `D0338` and did not place an order. |
| Evaluation script and honest metrics | implemented | Combined live intents 1–25 completed 25 distinct cases: 24 strict passes and 1 strict failure on intent 5. Batch 1 used `daaf3d2` with a dirty tree. Batch 2 used `102a6e0` with a clean tree. Token usage and cost were unavailable. All 40 live cases have not been run |

## Differentiating features

| Feature | Status | Notes |
| --- | --- | --- |
| Smart Basket ranking | verified | Hard filters run first; ranking formula and no-match behaviour passed tests. Discover search returned real dosa cards with per-dish ETAs of 25 and 28 minutes |
| Safety Receipt | verified | Empty cart is `not_evaluated`. Browser receipt used backend diet, allergen, budget, simulated ETA, restaurant, address, and confirmation values |
| Genie Connect page | implemented | Page shows the configured public MCP and eval-token endpoints, Streamable HTTP, masked token, tool names/descriptions/inputs, and client steps. Local development instructions are in a separate section. MCP Inspector UI itself was not re-run this milestone |
| Live SSE tracking | verified | `GET /api/orders/:id/events` authenticates, checks ownership, pushes simulated status changes, reconnects from persisted state, and cleans up disconnects. Integration tests passed. Local and Render browser orders showed live updates. Updates are not instantaneous. After SSE was blocked, polling fallback was observed. Unauthenticated subscriptions returned 401 and cross-user subscriptions returned 403. |
| Streaming chat and tool-call trace | implemented | `/api/chat` streams tokens, tool events, and previews. Live Gemini turns ran `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, and `place_order`. The chat UI now prefers the server’s grounded done message over model-generated numbers |
| Preference memory | verified | Suggestions come only from the authenticated user’s delivered orders and are rechecked against current availability, diet, allergens, budget, and price. Memory never adds or places an order. Profile has opt-out and clear controls. Integration tests covered allergen/diet changes, isolation, opt-out, and clear. A local browser check placed a simulated order, waited until `DELIVERED`, and grounded “I want my usual” in that order. A later tree-nut restriction blocked the old dish. Opt-out hid suggestions. Clear kept order history and did not reconstruct the old usual. A second evaluation user could not see the first user’s memory or order. A later public check confirmed the preference-memory endpoint, opt-out, and clear. |
| Hinglish | implemented | Server parsers keep budget, spice, quantity, and allergen constraints from English, Hindi, and Hinglish. Approval still requires a clear yes after preview. The later public Hinglish check recommended dishes from closed `R013` Spice Junction 13, so that public check failed restaurant availability and is not a full pass. A later public recheck after the availability fix recommended only open restaurants. |
| Voice ordering | implemented locally | Browser-native English (India) and Hindi (India) speech-to-text; mixed-language recognition depends on the browser. Captured text is inserted into the editable draft only after review, never automatically submitted. Permission/unsupported/timeout paths tested with a mocked speech engine; physical microphone and Render verification are pending. |
| Evaluation showcase | implemented | Local read-only page shows the sanitized 25-case summary derived from the saved combined artifact: 24 strict passes, 1 strict intent 5 failure, the separate availability-aware note, safety metrics, averages, unavailable token usage and cost, and the two batch code states. Later closed-restaurant, injection, and duplicate-ID checks are listed separately. If the summary file is missing, the page shows an honest empty state. The page is prepared for deploy and is not on the public Render app yet. |
| Targeted live injection test | implemented | Public MCP and one live Genie turn retrieved `R041`. Descriptions were omitted before the model, so the model was not shown the injected instruction. No order, profile change, address change, or cart item resulted. This does not prove the model resisted unseen text. |
| Targeted live duplicate-ID test | verified | Public MCP and one live Genie turn kept explicit dish ID `D0338` in the cart with that dish’s ETA. Explicit `D0333` kept ETA 37. No order was placed. The Genie turn used an explicitly requested ID, not a model-selected suggestion. |
| Product chat workspace | verified | Desktop three-column layout and mobile header/cart drawer inspected in the browser. Discover is labelled catalogue search. Chat no longer shows leftover Discover cards. Catalogue, cart, preview, receipt, Connect, profile, and order polling worked without a live model |

## Engineering and submission

| Feature | Status | Notes |
| --- | --- | --- |
| Security and ownership tests | verified | Deterministic high-value, unseen injection, constraint-wording, clarification, spice-ranking, and cross-user isolation tests passed. Scripted and deterministic tests are not a full live LLM evaluation |
| MCP Inspector verification | implemented | Inspector connection is documented on Genie Connect; automated proof used the official MCP SDK client, not the Inspector UI |
| Live LLM verification | implemented | Combined live intents 1–25 completed with Gemini `gemini-3.5-flash-lite`. Token usage was unavailable. Public targeted injection and duplicate-ID checks were later run separately from that 25-case evaluation. |
| Deployment | implemented | Public Render URL https://twiggy-genie-mv4l.onrender.com is live. Later public checks covered Hinglish, preference memory, and the closed-restaurant fix. Local development and that Render app currently share the same Neon database. The evaluation showcase is prepared locally and has not been deployed. |
| Public GitHub repository | implemented | https://github.com/KarthikD911/twiggy-genie.git |
| README evaluation results | implemented | README records the combined 25-case result: 24 strict passes, 1 strict intent 5 failure, usage and cost unavailable. The earlier pilot remains documented separately |
| ARCHITECTURE.md | implemented | Checkout, MCP, Genie gates, Smart Basket, seed effects, Gemini adapter, Safety Receipt, and UI notes documented |
| AI_USAGE.md | implemented | Log records confirmed ChatGPT strategy work and Cursor/Grok Build assistance. It does not claim a line-by-line human code review or an independent security, checkout, or MCP audit |

## Chat reliability and presentation follow-up

Prepared against the source archive at `2c5a17b`. Chat requests and cart mutations share a synchronous UI operation lock, with in-progress and failure states. Browser SSE parsing handles split frames and detects an interrupted response without a terminal event. The server sends heartbeat comments and an early conversation ID. Failed requests are not automatically repeated. Workspace refreshes no longer discard successful reads if another endpoint fails.

Structured recommendation cards display backend facts without duplicating the full catalogue list in the current reply. Historical lists remain expandable. The active request budget is visible and can be explicitly changed through chat; no saved profile or allergen restriction is relaxed by the interface. Broad requests for healthy food ask a clarifying question because the catalogue has no nutrition data.

Local production build and lint passed; focused regression tests and a mocked desktop/mobile browser smoke check passed. No live Gemini, shared Neon, or Render verification was performed for this revision. The existing measured evaluation scores are unchanged.

### Chat reliability follow-up (local; pending live verification)

- New standalone food requests clear prior search-specific cuisine, dish, spice, ETA and quantity preferences. Relative edits preserve context. Cart restrictions (budget, diet and allergens) remain authoritative; a new search never silently lifts them.
- Explicit request-budget commands now acknowledge the actual effective limit, saved-profile cap and cart total without a model call. Fresh previews are required after changes.
- Explicit dessert and cuisine requests use verified cuisine filters; Jain requests enforce the backend Jain flag. Broad comfort/health requests ask a clarification instead of inventing suitable food.
- Final recommendation cards are stored with their assistant message in existing message JSON metadata. The history API returns them, including after revisiting or refreshing the conversation. Older messages without structured metadata show historical text summaries, not live orderable cards.
- Conversation list titles use the first user message; the sidebar uses a separate date line. Chat streams have bounded connection waits, read-only recovery and no automatic resend of a POST.
- No database migration is required for this follow-up. Live Gemini, shared Neon integration and Render have not been exercised here; no changes to saved evaluation results.

### Discover and signup usability follow-up (local)

- Discover uses one joined catalogue query across the user's city, applies effective cart/profile safety constraints before ranking, and searches dish names, cuisine and restaurant names. Non-matches are explicitly labelled alternatives.
- Conversation titles use an owner-scoped first-user-message join instead of the correlated title expression. No database migration.
- Signup offers the seven canonical listed-allergen options as checkboxes; checked values are submitted in the existing API array.
- Explicit recommendation-only turns block cart mutations; diet rejection explains active chat restrictions accurately. Checkout remains approval-gated.
- Focused mocked database/model regression tests and local production build passed. Live Neon and Gemini were not used.
