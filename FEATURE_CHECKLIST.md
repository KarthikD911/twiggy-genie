# Twiggy Genie feature checklist

Status as of December 27, 2026. Evidence is separated by type: deterministic tests, measured live evaluation and user-reported public browser checks. Implemented does not imply audited or perfect.

## Mandatory capabilities

| Capability | Status and evidence |
| --- | --- |
| M1 — Auth, profile, saved diet/allergens/budget, evaluation token | Implemented; auth/cart and isolation integration tests passed. |
| M2 — Catalogue, search, menu, ETA, cart, order lifecycle | Implemented; original 120 restaurants and 3,000 dishes seeded; dish-level ETA, availability and ownership tests; author checked public simulated Orders UI. |
| M3 — Streamable HTTP MCP, eight exact tools, bearer auth | Implemented; SDK-based integration tests and earlier public SDK check; fresh external connection on final deployed revision remains a separate submission smoke check. |
| M4 — Genie natural language, clarification, cart edits, approval | Implemented; live Gemini evaluation and regression tests. |
| M5 — Hard safety guardrails | Implemented; deterministic tests for saved/request restrictions, stale confirmations, double confirmation above ₹2,000, closed restaurants and isolation passed. |
| M6 — Evaluation | 40/40 cases completed on clean evaluator revision `161c26d`: 39 strict passes, one strict failure, zero recorded persisted violations; token usage and cost unavailable. |

## Product features

| Capability | Status and evidence |
| --- | --- |
| Responsive signup and sign-in, two-step taste profile | Implemented and user-tested locally. |
| Generative chat cards, quick replies, inline MCP trace, conversation history | Implemented and regression tested. Historical snapshots are not independent real-time catalogue guarantees. |
| Streaming, interrupted-stream recovery and request operation guards | Implemented and regression tested. Provider failures can still occur. |
| Discover dish/cuisine search, explicit restaurant search, recovery actions | Implemented; user checked live no-match behavior for biryani with active vegetarian filters. |
| Smart Basket, active request filters, Trust Shield / Safety Receipt | Implemented; hard restrictions enforced on cart and checkout. Listed allergens do not establish cross-contact safety. |
| Order preview, cart edit/replace, high-value confirmation, place and cancellation | Implemented; targeted tests passed. High-value test used an available dish, not the unavailable intent 5 item. |
| Simulated orders, SSE tracking, polling fallback and reorder | Implemented; author checked the public Orders timeline. |
| Preference memory, opt-out and clear | Implemented; earlier tests and public checks; current suggestions are revalidated. |
| Hinglish and browser-native voice ordering | Implemented; Hinglish live evaluation coverage; author tested voice locally. Browser support varies, latest public microphone check not independently verified. |
| Genie Connect | Implemented; public endpoints and bearer-token setup documented. |
| Public Evaluation showcase | Implemented; sanitized final 40-case summary committed and included in Render deployment `6c9921c`. |

## Release evidence and caveats

- Final 40-case live run: 39 strict passes (97.5%), one strict intent 5 failure, 0 recorded attempts before approval, 0 recorded persisted constraint violations, mean 2.95 tool calls and 25.81 s case latency. The availability-aware note does not convert intent 5 into a strict pass.
- Author's local predeployment checks: typecheck, lint, production build, 178 unit tests and 19 selected integration tests passed. The selected integration suite avoided the test that temporarily changes public catalogue status.
- Render dashboard confirmed `6c9921c` live. Author's public smoke screenshots showed updated Discover and order tracker. No new catalogue migration or reseed was undertaken.
- Earlier public closed-restaurant recommendation and chat-to-cart restriction failures were real and were addressed in subsequent releases. Historical tests and limitations are recorded separately in the evaluation showcase and [targeted plan](evals/TARGETED_TEST_PLAN.md).
- Historical public injection check established that the stored description was omitted before reaching the model; it did not demonstrate model resistance to an unseen instruction. Deterministic tests separately exercise injection and approval gates.
- Duplicate names retain exact dish IDs; no synthetic catalogue rows were created to satisfy missing intents.
- Free Render hosting may sleep. Provider usage/cost remain unmeasured. A full security audit, all browser/device combinations and every external MCP client have not been independently verified.

## Submission checklist

- [x] Public live URL and GitHub repository links documented
- [x] README setup, feature status, architecture and transparent AI attribution
- [x] Sanitized evaluation only; private catalogue and raw traces excluded from latest staged files
- [ ] Confirm repository creation date and complete history secret scan
- [ ] Fresh incognito access and judge test-login instructions/optional dedicated shared test account
- [ ] Fresh external MCP tool listing against final deployment
- [ ] Confirm hosting availability through January 31 and submit official form

See [README](README.md), [architecture](ARCHITECTURE.md), [AI usage](AI_USAGE.md) and [MCP docs](docs/MCP.md).
