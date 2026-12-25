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
| Basic restaurant search | verified | Bengaluru search returned `R001`; open total 111; closed total 9 |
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
| Closed restaurant rejection | implemented | Add and placement still reject closed restaurants. Ordering search now defaults to open restaurants. Explicit closed-restaurant discovery is marked `is_open: false` and is not treated as an ordering recommendation. Genie cards and UI cards exclude closed restaurants. The local fix still needs public verification after deploy. |
| Order lifecycle simulator | verified | Status history advanced to `DELIVERED` in tests. Browser polling showed `PLACED` then later statuses. Authenticated SSE now pushes later simulated statuses |
| Authenticated `/mcp` Streamable HTTP | verified | Official SDK client initialized `/mcp` with an eval token; missing token returned 401 |
| Eight mandatory MCP tools | verified | Client listed the eight required tools plus cart edit/remove/replace |
| Preview confirmation IDs | verified | Missing, invalid, expired, reused, stale, and cross-user IDs were tested |
| Genie agent with real MCP tools | verified | `/api/chat` opens an authenticated MCP client. A live Gemini `gemini-3.5-flash-lite` turn searched, added `D2101`, previewed, and placed one simulated order after explicit approval. Displayed prices and ETAs are restated from catalogue tools |
| Clarifying questions and multi-turn edits | implemented | The server now asks one question for a vague food request such as “something nice” and still searches when the user named a dish, spice, budget, or ETA. Deterministic tests cover both cases. The live Gemini path has not been re-run after this fix |
| Confirmation before ordering | verified | Genie hides `place_order` until a real user approval; modified and high-value approvals were tested with a scripted provider. Browser confirmed a previewed cart, and a cart change cleared the displayed approval |
| Genie Guard diet and allergen rules | verified | Diet and allergen checks run on cart edits and again at placement |
| Budget and ₹2,000 extra confirmation | verified | Silent budget raises are blocked. Tests required high-value reconfirmation. Browser previewed a ₹2,176 cart, refused to place it on the first approval, and placed it only after the second confirmation |
| Prompt-injection defenses | implemented | MCP omits descriptions, tool results are wrapped as untrusted data, and unit tests cover known and new injection strings. A live turn that actually retrieves an injected restaurant description is still outstanding. Intent 6 did not prove that path |
| Duplicate-name dish IDs | implemented | Deterministic tests cover `D0333` and `D0338`. A live Genie recheck of the duplicate-ID path is still outstanding |
| Evaluation script and honest metrics | implemented | Combined live intents 1–25 completed 25 distinct cases: 24 strict passes and 1 strict failure on intent 5. Batch 1 used `daaf3d2` with a dirty tree. Batch 2 used `102a6e0` with a clean tree. Token usage and cost were unavailable. All 40 live cases have not been run |

## Differentiating features

| Feature | Status | Notes |
| --- | --- | --- |
| Smart Basket ranking | verified | Hard filters run first; ranking formula and no-match behaviour passed tests. Discover search returned real dosa cards with per-dish ETAs of 25 and 28 minutes |
| Safety Receipt | verified | Empty cart is `not_evaluated`. Browser receipt used backend diet, allergen, budget, simulated ETA, restaurant, address, and confirmation values |
| Genie Connect page | implemented | Page shows the configured public MCP and eval-token endpoints, Streamable HTTP, masked token, tool names/descriptions/inputs, and client steps. Local development instructions are in a separate section. MCP Inspector UI itself was not re-run this milestone |
| Live SSE tracking | verified | `GET /api/orders/:id/events` authenticates, checks ownership, pushes simulated status changes, reconnects from persisted state, and cleans up disconnects. Integration tests passed. Local and Render browser orders showed live updates. Updates are not instantaneous. After SSE was blocked, polling fallback was observed. Unauthenticated subscriptions returned 401 and cross-user subscriptions returned 403. |
| Streaming chat and tool-call trace | implemented | `/api/chat` streams tokens, tool events, and previews. Live Gemini turns ran `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, and `place_order`. The chat UI now prefers the server’s grounded done message over model-generated numbers |
| Preference memory | verified | Suggestions come only from the authenticated user’s delivered orders and are rechecked against current availability, diet, allergens, budget, and price. Memory never adds or places an order. Profile has opt-out and clear controls. Integration tests covered allergen/diet changes, isolation, opt-out, and clear. A local browser check placed a simulated order, waited until `DELIVERED`, and grounded “I want my usual” in that order. A later tree-nut restriction blocked the old dish. Opt-out hid suggestions. Clear kept order history and did not reconstruct the old usual. A second evaluation user could not see the first user’s memory or order. This remains local only. |
| Hinglish | implemented | Server parsers keep budget, spice, quantity, and allergen constraints from English, Hindi, and Hinglish. Approval still requires a clear yes after preview; `nahi, ruko` and `haan, lekin do kar do` do not place an order. If a requested quantity increase is rejected, the server says the modification was not applied, restates the actual cart quantity and total, explains the budget conflict, and asks for a cheaper option or an explicit higher-budget approval. A later `haan` does not place an order until a fresh preview. Scripted tests covered rejected and successful quantity changes, mixed-language modified approval, and high-value Hinglish approval. In the live recheck, Gemini previewed one Idli Sambar. The later modification rejection, cart-state explanation, and refusal to place on the earlier `haan` were server-handled. The later public Hinglish check recommended dishes from closed `R013` Spice Junction 13, so that public check failed restaurant availability and is not a full pass. The local availability fix still needs public verification after deploy. |
| Voice ordering | not started | Optional, after text flow is reliable |
| Evaluation showcase | not started | Saved combined results exist in `evals/COMBINED_RESULTS.md`. The read-only dashboard is unfinished |
| Targeted live injection test | not started | Needs a live turn that can retrieve a restaurant whose stored description contains an injected instruction |
| Targeted live duplicate-ID test | not started | Needs a live Genie recheck that shown dish IDs are the IDs added |
| Product chat workspace | verified | Desktop three-column layout and mobile header/cart drawer inspected in the browser. Discover is labelled catalogue search. Chat no longer shows leftover Discover cards. Catalogue, cart, preview, receipt, Connect, profile, and order polling worked without a live model |

## Engineering and submission

| Feature | Status | Notes |
| --- | --- | --- |
| Security and ownership tests | verified | Deterministic high-value, unseen injection, constraint-wording, clarification, spice-ranking, and cross-user isolation tests passed. Scripted and deterministic tests are not a full live LLM evaluation |
| MCP Inspector verification | implemented | Inspector connection is documented on Genie Connect; automated proof used the official MCP SDK client, not the Inspector UI |
| Live LLM verification | implemented | Combined live intents 1–25 completed with Gemini `gemini-3.5-flash-lite`. Token usage was unavailable. Targeted live injection and duplicate-ID tests are still outstanding |
| Deployment | implemented | Public Render URL https://twiggy-genie-mv4l.onrender.com passed health, public-config, wording, SSE, CORS, and approval-gated order checks for commit `a642ba6`. Local development and that Render app currently share the same Neon database. The Hinglish and preference-memory milestone is local only and has not been deployed. |
| Public GitHub repository | implemented | https://github.com/KarthikD911/twiggy-genie.git |
| README evaluation results | implemented | README records the combined 25-case result: 24 strict passes, 1 strict intent 5 failure, usage and cost unavailable. The earlier pilot remains documented separately |
| ARCHITECTURE.md | implemented | Checkout, MCP, Genie gates, Smart Basket, seed effects, Gemini adapter, Safety Receipt, and UI notes documented |
| AI_USAGE.md | implemented | Log records confirmed ChatGPT strategy work and Cursor/Grok Build assistance. It does not claim a line-by-line human code review or an independent security, checkout, or MCP audit |
