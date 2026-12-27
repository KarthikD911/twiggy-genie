# Twiggy Genie feature checklist

Status as of December 27, 2026. Evidence is separated by type: deterministic tests, measured live evaluation and user-reported public browser checks. Implemented does not imply audited or perfect.

## Mandatory capabilities

| Capability | Status and evidence |
| --- | --- |
| M1 — Auth, profile, saved diet/allergens/budget, evaluation token | Implemented; auth/cart and isolation integration tests passed. |
| M2 — Catalogue, search, menu, ETA, cart, order lifecycle | Implemented; original 120 restaurants and 3,000 dishes seeded; dish-level ETA, availability and ownership tests; author checked public simulated Orders UI. |
| M3 — Streamable HTTP MCP, eight exact tools, bearer auth | Implemented; SDK-based integration tests and author-reported public SDK checks of the eight required tools, schemas and authenticated cart access before category fix `09273b7`; see README for release evidence. |
| M4 — Genie natural language, clarification, cart edits, approval | Implemented; live Gemini evaluation and regression tests. |
| M5 — Hard safety guardrails | Implemented; deterministic tests for saved/request restrictions, stale confirmations, double confirmation above ₹2,000, closed restaurants and isolation passed. |
| M6 — Evaluation | 40/40 cases completed on clean evaluator revision `1753a2e`: 39 strict passes, one strict failure, zero recorded persisted violations; token usage and cost unavailable. |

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
| Hinglish and browser-native voice ordering | Implemented; Hinglish live evaluation coverage; author tested voice locally, including the subsequent microphone cleanup change. Browser support varies; production microphone release was not independently verified. |
| Genie Connect | Implemented; public endpoints and bearer-token setup documented. |
| Public Evaluation showcase | Implemented; sanitized final 40-case summary published in Render deployment `6c9921c`; the later `13f8315` deployment included voice/documentation updates. |

## Release evidence and caveats

- Final 40-case live run: 39 strict passes (97.5%), one strict intent 5 failure, 0 recorded attempts before approval, 0 recorded persisted constraint violations, mean 3.05 tool calls and 25.17 s case latency. The availability-aware note does not convert intent 5 into a strict pass.
- Author's predeployment checks on the earlier evaluated application revision: typecheck, lint, production build, 178 unit tests and 19 selected integration tests passed. The selected integration suite avoided the test that temporarily changes public catalogue status.
- Render screenshots confirmed deployments of `6c9921c` and later `13f8315`. The author checked public Discover and order tracking. The later voice privacy patch passed 11 focused unit tests, frontend typecheck and focused lint in the source workspace; the author checked voice locally. No new catalogue migration or reseed was undertaken. The final 40-case evaluation was subsequently rerun.
- Later release evidence: author-reported 13/13 targeted public safety checks before `09273b7`, 10/10 successful warm HTTP requests across health and restaurant search, and 46/46 focused chat-reliability tests after that fix. The source workspace passed 202/202 unit tests, server typecheck and targeted lint. The fresh 40-intent evaluation retained the 97.5% strict success rate with zero recorded constraint violations. See [release verification](README.md#later-release-verification-december-27-2026).
- Earlier public closed-restaurant recommendation and chat-to-cart restriction failures were real and were addressed in subsequent releases. Historical tests and limitations are recorded separately in the evaluation showcase and [targeted plan](evals/TARGETED_TEST_PLAN.md).
- Historical public injection check established that the stored description was omitted before reaching the model; it did not demonstrate model resistance to an unseen instruction. Deterministic tests separately exercise injection and approval gates.
- Duplicate names retain exact dish IDs; no synthetic catalogue rows were created to satisfy missing intents.
- Free Render hosting may sleep. Provider usage/cost remain unmeasured. A full security audit, all browser/device combinations and every external MCP client have not been independently verified.

See [README](README.md), [architecture](ARCHITECTURE.md), [evaluation methodology](evals/INTERPRETATION.md) and [MCP docs](docs/MCP.md).
