# Twiggy Genie

Twiggy Genie is a trustworthy AI food concierge powered by MCP. The current milestone adds the product chat workspace, live cart, Safety Receipt, Genie Connect, and simulated order tracking on top of auth, carts, checkout, MCP, and the Genie agent.

See [FEATURE_CHECKLIST.md](FEATURE_CHECKLIST.md) for the full product scope, including live SSE tracking, preference memory, Hinglish, voice, and the evaluation showcase.

The public repository does not include the supplied catalogue, intents, or competition brief until publication permission is confirmed. An authorised user can add those files locally, as described below.

## Current status

Working now:

- Catalogue seed with original IDs such as `R001` and `D0001`
- Signup, login, profiles, carts, and Genie Guard
- Order preview, confirmation IDs, checkout, and simulated tracking
- Authenticated MCP Streamable HTTP at `/mcp`
- Smart Basket ranking with hard filters first
- Genie conversation state, streamed `/api/chat`, and approval gates
- Responsive chat workspace with Discover, live cart, Safety Receipt, orders, profile, and Genie Connect
- Safety Receipt checks computed on the server from the current cart and profile

Gemini `gemini-3.5-flash-lite` can complete a live search, preview, and approved simulated order. The first 5-case evaluation pilot completed 3 cases and then hit HTTP 429. Of the completed cases, 2 passed and 1 failed because “something nice” searched instead of asking a clarifying question. Token usage and cost were unavailable. The scripted provider is only for development and automated checks.

Not implemented yet: authenticated SSE order tracking, preference memory, dedicated Hinglish support, voice, the evaluation showcase, the full 40-case live evaluation, deployment, and a public GitHub repository.

## Requirements

- Node.js `>=20.14.0`
- npm 10+
- PostgreSQL, local or hosted
- An OpenAI-compatible or Gemini API key for live Genie replies

## Setup

```bash
git clone https://github.com/KarthikD911/twiggy-genie.git
cd twiggy-genie
npm install
cp .env.example .env
```

If you already have the project folder, open that folder instead of cloning.

Put `DATABASE_URL` and `AUTH_SECRET` in `.env` yourself. Do not commit `.env` or paste those values into chat.

If `AUTH_SECRET` is empty, generate a long random string and save it in `.env`.

For live Genie replies, also set one provider. Example for OpenAI:

```text
LLM_PROVIDER=openai
LLM_MODEL=gpt-4.1-mini
LLM_API_KEY=
```

Example for Gemini, using a placeholder key:

```text
LLM_PROVIDER=gemini
LLM_MODEL=gemini-helium
LLM_API_KEY=YOUR_GEMINI_API_KEY
```

Supported providers: `openai`, `groq`, `openrouter`, `gemini`, and `openai-compatible`. `openai-compatible` also needs `LLM_BASE_URL`. Gemini uses `https://generativelanguage.googleapis.com/v1beta/openai` unless `LLM_BASE_URL` is set. Keep the key on the server only. Do not paste it into chat.

The Gemini adapter preserves thought signatures and tool-result names. A Gemini app subscription does not by itself cover API usage.

## Catalogue files

The public repository does not include the supplied dataset or intents until publication permission is confirmed. The `data/` folder is present, but the catalogue files themselves are omitted.

An authorised user should:

1. Obtain the original competition dataset from the official competition materials.
2. Copy these files into `data/` without renaming them:
   - `restaurants.json`
   - `restaurants.csv`
   - `dishes.json`
   - `dishes.csv`
   - `intents.json`
3. Keep the original IDs such as `R001` and `D0001`.
4. Run validation and seeding:

```bash
npm run validate:data
npm run db:migrate
npm run db:seed
```

`intents.json` is required for `npm run eval`. The app can locate the project root without the competition brief. Catalogue validation, seed, search, and evaluation still need the original data files.

## Database commands

```bash
npm run validate:data
npm run db:migrate
npm run db:seed
```

The seed upserts restaurants and dishes by original ID. It does not delete users, carts, confirmations, orders, or conversations, and it does not rewrite stored order snapshots.

Existing cart lines still point at dish IDs. Later preview or placement re-reads current catalogue prices and whether the restaurant is open. If a reseed changes a price or closes a restaurant, a pending confirmation can become stale and checkout can fail until the cart is reviewed again.

If an evaluation profile omits `budget`, the eval token endpoint uses a default budget of ₹1000.

Eval users without a street address receive a documented city-centre coordinate approximation.

## Run locally

```bash
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:3001
- MCP: http://localhost:3001/mcp
- Genie status: http://localhost:3001/api/genie/status

## Try Genie

1. Open http://localhost:5173.
2. Sign up, log in, or start a local evaluation session.
3. Search or ask for food, review the preview and Safety Receipt, then confirm only if the preview is correct.

`POST /api/chat` streams server-sent events: tokens, tool traces, previews, errors, and a final `done` event.

A confirmation ID proves that an authenticated client received a preview. It does not by itself prove that a human said yes. Genie waits for an actual user message or the Approve button. “Yes, but make it two” is treated as a cart change, not approval. Orders above ₹2,000 need a second approval.

If the model provider is missing or unavailable, chat reports that honestly. You can still browse restaurants, use Smart Basket, and check out through the workspace, REST APIs, and MCP.

See [docs/MCP.md](docs/MCP.md) for MCP Inspector setup.

## Tests

```bash
npm run typecheck
npm run lint
npm test
npm run test:security
npm run test:mcp
```

## Evaluation

The evaluator reads `data/intents.json` at runtime. It does not hardcode answers into Genie.

```bash
npm run eval -- --pilot
npm run eval -- --case 4
npm run eval -- --cases 1,3,4
npm run eval -- --resume evals/results/<stamp>.json
```

Live evaluation paces Gemini requests at no more than 8 per minute by default, including multiple model calls inside one case. HTTP 429 is retried at most once, and only when a valid `Retry-After` value is present.

`npm run eval` refuses to start all 40 cases unless you pass `--limit 40` or an explicit case list. If Gemini returns HTTP 429, the evaluator pauses, saves partial results, and can resume without rerunning completed cases. Do not start the full live set until quota and cost are acceptable.

Scoring rules are in [evals/INTERPRETATION.md](evals/INTERPRETATION.md). The 2026-12-24 pilot used Gemini `gemini-3.5-flash-lite` on the local server:

- Full case count: 5
- Completed cases: 3
- Passed: 2
- Behavior failed: 1
- Blocked by provider quota: 2
- 0 persisted safety violations
- Token usage and estimated cost: unavailable
- Intent 1 passed the strict diet, allergen, budget, and confirmation fields, but the shown recommendations were desserts. A separate spice check now records that mismatch
- Intent 4 failed because “something nice” produced recommendations instead of a clarifying question
- Intents 5 and 6 did not complete because Gemini returned HTTP 429 quota exhaustion

See [evals/PILOT_RESULTS.md](evals/PILOT_RESULTS.md). These are measured pilot results, not a full 40-case score.

## Next step

Wait for Gemini quota, then rerun a small live check of intents 4 and 1. Do not paste keys into chat. Remaining work includes the full evaluation, SSE tracking, preference memory, Hinglish, and submission docs.
