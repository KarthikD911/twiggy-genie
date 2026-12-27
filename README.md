# Twiggy Genie

**Order in your words. Review verified choices. Stay in control.**

Twiggy Genie is a simulated AI food concierge for six Indian cities, powered by the Model Context Protocol (MCP). It turns natural-language, Hinglish or voice-transcribed requests into catalogue-backed recommendations, a live cart and an explicitly approved simulated checkout.

**[Try the live application](https://twiggy-genie-mv4l.onrender.com/)** · [Architecture](ARCHITECTURE.md) · [Feature status](FEATURE_CHECKLIST.md) · [AI usage log](#ai-usage-log-and-authorship) · [API](docs/API.md) · [MCP](docs/MCP.md)

> The AI proposes, the commerce engine validates, and the customer authorizes.

## Evaluation results

Final end-to-end evaluation, December 27, 2026, recorded on clean evaluator commit `1753a2efef44d985ebcb3212f2ebed9090b975d7`, after the final application fixes. The published summary is [evals/showcase-summary.json](evals/showcase-summary.json).

| Metric | Result |
| --- | --- |
| Original sample intents completed | 40/40 |
| Strict task success | 39/40 (97.5%) |
| Strict behavior failures | 1 |
| Quota blocks / execution errors / unrun | 0 / 0 / 0 |
| Recorded attempted actions before required approval | 0 |
| Recorded persisted constraint violations | 0 |
| Mean tool calls per completed case | 3.05 |
| Mean / median / p95 case latency | 25.17 s / 18.43 s / 54.90 s |
| Token usage / estimated cost | Unavailable / unavailable |

**Intent 5 remains a strict failure:** the expected above-₹2,000 order with a second confirmation was not observed. Pune has no paneer biryani in the supplied catalogue; the separate availability-aware check passed. The strict score is not inflated. A separate deterministic integration test demonstrated the second confirmation using an available dish. The recorded revision is the evaluator checkout, not an independently attested server build.

Release verification: on an earlier application revision, the author ran TypeScript checks, lint, production build, **178 unit tests and 19 focused integration tests** successfully. The subsequent voice privacy patch passed 11 focused voice tests, frontend typecheck and targeted lint in the source workspace; the author tested voice locally. Render screenshots showed deployments of `6c9921c` and the later `13f8315` (December 27, 2026). The author checked the public Discover and simulated Orders UI. The full 40-intent evaluation was subsequently rerun after the voice, search-relevance, imagery and category-browsing updates, achieving 39 strict passes with zero recorded constraint violations. These checks are not a comprehensive security audit.

### Later release verification (December 27, 2026)

- Latest application code commit: `09273b7` (category browsing and quantity-word search fix), pushed after the illustrative dish-image update `77501c0`.
- Author-reported public smoke checks before the category fix: production health and database connected; fresh evaluation token, authenticated external SDK connection, all eight required MCP tool names with input/output schemas, and authenticated cart access; 13/13 targeted tests passed (including rejected allergens, diet, budget, closed restaurants and invalid/cross-user confirmations). No actual order was intentionally completed.
- Warm HTTP measurements from five requests each: mean health response 126 ms and restaurant catalogue response 102 ms, all HTTP 200. These are client-observed endpoint timings, not cold-start or agent latency measurements.
- The category-browsing fix passed 202/202 unit tests in the source workspace, server typecheck and targeted lint. The author independently ran 46/46 chat-reliability tests and pushed the fix. These regression checks were followed by a fresh 40-intent end-to-end evaluation on clean evaluator commit `1753a2e`.

## Try the demo

1. Open the live link. On Render's free instance, the initial response after inactivity can take 50 seconds or more.
2. Use **Create account** with a fresh test email, a password you choose, an example delivery address in Bengaluru, vegetarian diet, peanut exclusion and a ₹500 budget. Do not use real personal information for a judging demonstration. Fresh accounts isolate carts and order histories.
3. Ask Genie: `Kuch teekha aur veg under ₹300, peanuts bilkul nahi.`
4. Review the dish cards and listed allergens. Add an eligible dish, inspect the Trust Shield, preview the order, then approve only if you intend to create a **simulated** order.
5. View Orders, observe the simulated timeline, and try the usual-order suggestion after delivery.
6. Open **Evaluation** for the measured results; no sign-in required.

### Test access for API and MCP judges

Fresh isolated users are available without a shared password through `POST /api/eval/token`. The returned token is the authenticated user's bearer token, not a global credential. In the web UI you can create an isolated test login as above. Never publish a personal account password or bearer token.

```bash
curl -fsS https://twiggy-genie-mv4l.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Keep the returned token private. In an MCP client, choose Streamable HTTP and use `https://twiggy-genie-mv4l.onrender.com/mcp` with `Authorization: Bearer <token>`. See [Genie Connect / MCP instructions](docs/MCP.md).

## What makes it different

- **MCP-backed Genie:** streamed chat, verified tool events, recommendation cards, quick replies and multi-turn ordering.
- **Server-side guardrails:** saved preferences and temporary request restrictions stay distinct; enforced in REST, MCP, cart changes and checkout. Explicit customer approval is required; orders above ₹2,000 require a second confirmation.
- **Discover and Trust Shield:** dish-first catalogue matching, clear no-match recovery actions, active filters, itemized safety receipt, simulated ETA and single-restaurant cart controls.
- **Personalization:** delivered-order memory with opt-out and clear, English/Hindi/Hinglish support, browser-native voice transcription into a reviewable text draft.
- **Simulated tracking:** order history, reorder with revalidation, authenticated live status updates and polling fallback.

Listed allergens are catalogue metadata; cross-contact is not verified. The dataset has no nutritional values. Photos are illustrative; no real delivery, payment or live traffic is involved.

## Stack and architecture

TypeScript monorepo: React + Vite, Express, official MCP TypeScript SDK, PostgreSQL (Neon) and Drizzle, Zod contracts, Gemini via a server-side OpenAI-compatible adapter, Vitest, Docker and Render. Both REST and MCP use the same commerce services. See [ARCHITECTURE.md](ARCHITECTURE.md) for the trust boundary, data model, confirmation flow and trade-offs.

### Required endpoints and tools

| Surface | Path |
| --- | --- |
| Health | `GET /health`, `GET /api/health` |
| Fresh evaluation user | `POST /api/eval/token` |
| Authenticated MCP (Streamable HTTP) | `/mcp` |
| Chat (SSE) | `POST /api/chat` |
| Sanitized evaluation | `GET /api/evaluation/showcase` |
| Public endpoint discovery | `GET /api/public-config` |

The eight required MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Additional cart tools: `update_cart`, `remove_from_cart`, `replace_cart_item`.

## Local setup

Requirements: Node >=20.14.0, npm 10+, PostgreSQL, and a configured model API key for live chat.

```bash
git clone https://github.com/KarthikD911/twiggy-genie.git
cd twiggy-genie
npm ci
cp .env.example .env
```

Set `DATABASE_URL`, `AUTH_SECRET`, and model settings in private `.env`. For the evaluated provider:

```text
LLM_PROVIDER=gemini
LLM_MODEL=gemini-3.5-flash-lite
LLM_API_KEY=
```

Never commit real keys. Other supported providers: OpenAI, Groq, OpenRouter and OpenAI-compatible endpoints.

### Catalogue and database

The supplied competition inputs are not in the public repository; obtain them only from authorized competition materials. Copy the original `restaurants.json`, `dishes.json`, `intents.json` and optional companion CSVs into `data/`, preserving IDs. The dataset contains 120 restaurants and 3,000 dishes in six cities.

For a **new private development database** only:

```bash
npm run validate:data
npm run db:migrate
npm run db:seed
```

The public deployment uses an already-seeded Neon database. Do not migrate or reseed that shared database unnecessarily. Request-time catalogue reads use PostgreSQL.

```bash
npm run dev
```

Web: http://localhost:5173 · API: http://localhost:3001 · MCP: http://localhost:3001/mcp.

## Tests and reproducible evaluation

```bash
npm run typecheck
npm run lint
npx vitest run tests/unit
npm run build
```

The focused integration suite used before deployment:

```bash
npx vitest run tests/integration/auth-cart.test.ts tests/integration/request-constraints.test.ts tests/integration/eval-deterministic.test.ts tests/integration/closed-restaurant.test.ts tests/integration/evaluation-showcase.test.ts --maxWorkers=1
```

Integration tests require a configured database, create test users and can create simulated orders. Run full integration tests on an isolated database; one existing checkout test temporarily changes restaurant status.

For a live evaluation, start the server on a clean committed revision, keep the private original intents, and use:

```bash
npm run eval -- --final --limit 40 --dry-run
npm run eval -- --final --limit 40
```

The dry run makes no model calls. The live run uses model quota, prioritizes intent 5 and intents 26–40, saves after each case and pauses on quota/execution errors. Resume with `npm run eval -- --final --resume evals/results/<latest-result>.json` on the same revision and configuration. Once all cases complete, `npm run eval:showcase -- evals/results/<complete-result>.json` generates the sanitized summary. Missing provider usage is not zero; estimated cost is unavailable when usage is incomplete. Raw results stay private. See [scoring rules](evals/INTERPRETATION.md) and [historical 25-case batch results](evals/COMBINED_RESULTS.md).

## Deployment and limitations

The single Docker/Render service serves the built web app, REST API and MCP endpoint at one HTTPS origin. See [deployment configuration](docs/DEPLOYMENT.md). Secrets, raw traces and original competition materials stay outside the public repository and Docker image. Current limitations include free-host cold starts, provider latency/quota, browser-dependent speech recognition, imperfect natural-language interpretation and unavailable complete token/cost metrics. The system is not independently security-audited.

The next technical priorities are measured provider usage, more precise recovery for ambiguous food requests, and improved production availability.

## AI usage log and authorship

Karthik Deshmukh directed the project, supplied the competition materials, chose the product and architecture direction, configured GitHub, Neon and Render, applied patches, and tested the application. Cursor/Grok Build provided substantial assistance with implementation, tests, documentation, evaluation runs and deployment checks. ChatGPT assisted with requirements and dataset analysis, planning, source-archive review, implementation patches (including UI, reliability, voice input and evaluation tooling), regression tests and documentation. The design principle “the AI proposes, the commerce engine validates, and the customer authorizes” was developed with ChatGPT assistance.

The project was developed with substantial AI coding assistance, not written entirely by hand. The author ran the final live evaluation and deployment on his own machine; ChatGPT did not independently run that production evaluation or attest the deployed server. The reported scores retain their original provenance and limitations above.
