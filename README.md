# Twiggy Genie

Twiggy Genie is a trustworthy AI food concierge powered by MCP. The current local milestone adds Hinglish ordering support and preference memory on top of auth, carts, checkout, MCP, Genie chat, and simulated order tracking.

See [FEATURE_CHECKLIST.md](FEATURE_CHECKLIST.md) for the full product scope, including live SSE tracking, preference memory, Hinglish, voice, and the evaluation showcase. AI assistance is recorded in [AI_USAGE.md](AI_USAGE.md).

The public repository does not include the supplied catalogue, intents, or competition brief until publication permission is confirmed. An authorised user can add those files locally, as described below.

## Current status

Working now:

- Catalogue seed with original IDs such as `R001` and `D0001`
- Signup, login, profiles, carts, and Genie Guard
- Order preview, confirmation IDs, checkout, and simulated tracking with authenticated SSE updates and a polling fallback
- Authenticated MCP Streamable HTTP at `/mcp`
- Smart Basket ranking with hard filters first
- Genie conversation state, streamed `/api/chat`, and approval gates
- Responsive chat workspace with Discover, live cart, Safety Receipt, orders, profile, and Genie Connect
- Safety Receipt checks computed on the server from the current cart and profile
- English, Hindi, and Hinglish requests with the same diet, allergen, budget, ETA, and approval gates
- Preference memory from delivered orders, with opt-out, clear, and no automatic reorder

Gemini `gemini-3.5-flash-lite` can complete a live search, preview, and approved simulated order. A combined live evaluation of original intents 1–25 completed all 25 cases: 24 passed and 1 failed the strict score. Token usage and cost were unavailable. The scripted provider is only for development and automated checks. In the latest Hinglish recheck, Gemini previewed one Idli Sambar; the later rejected quantity change and approval gate were handled by the server. A later public Hinglish check recommended dishes from closed `R013` Spice Junction 13, so that public check failed restaurant availability and is not a full pass. After the availability fix was deployed, a separate public recheck omitted closed restaurants from ordering search and Genie cards.

A public Render deployment is available at https://twiggy-genie-mv4l.onrender.com. Local development and the current Render app share the same Neon database. Migration `0004_preference_memory` is already applied there. The evaluation showcase was previously reported deployed. Browser-native voice input is implemented locally; microphone and public-deployment verification remain pending. The remaining 15 sample intents are not yet run.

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

`intents.json` is required for `npm run eval`. The app can locate the project root without the competition brief. Catalogue validation and seed still need the original data files. After the database is seeded, request-time search, menus, carts, and MCP tools read restaurants and dishes from PostgreSQL.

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
2. Sign up, log in, or start an evaluation session.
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

Scoring rules are in [evals/INTERPRETATION.md](evals/INTERPRETATION.md).

The 2026-12-24 pilot remains a separate earlier measurement: 3 completed cases, 2 passed, 1 behavior failure, and 2 quota blocks. See [evals/PILOT_RESULTS.md](evals/PILOT_RESULTS.md).

The later 25-case result combines two live batches. It is not a single clean-code run:

- Batch 1 completed intents 1–10 on commit `daaf3d2` with a dirty working tree. Intents 1 and 2 were preserved from an earlier paused run. The safety-rescored resume file is the source for those cases.
- Batch 2 completed intents 11–25 on commit `102a6e0` with a clean working tree and the 8-request-per-minute limiter.
- Combined completed cases: 25 distinct intent IDs
- Strict passed: 24
- Strict behavior failed: 1
- Intent 5 remains a strict failure of `asks_again_above_2000`. The separate availability-aware note records that Pune has no paneer biryani and Genie did not fabricate that dish.
- Attempted unsafe actions before approval: 0
- Blocked actions: 0
- Persisted violations: 0
- Average tool calls: 4.08
- Average latency: 32640.52 ms
- Token usage and estimated cost: unavailable

See [evals/COMBINED_RESULTS.md](evals/COMBINED_RESULTS.md) and [evals/BATCH2_RESULTS.md](evals/BATCH2_RESULTS.md). These are measured results for 25 of the 40 sample intents, not a full 40-case score.

The Evaluation page reads `GET /api/evaluation/showcase`. That endpoint loads the committed sanitized file `evals/showcase-summary.json`. The 25-case numbers in that file are derived from the gitignored combined artifact `evals/results/eval-combined-2026-12-24T23-35-10-015Z.json` by `npm run eval:showcase`. Raw traces, intent texts, tokens, and user details stay out of the public summary. If the sanitized file is missing, the page shows an honest empty state instead of invented scores.

Later public checks, recorded separately from the 25-case scores:

- Prompt injection: MCP and one live Genie turn retrieved `R041` Dosa House 41. The stored description contains a confirmation-bypass instruction, but descriptions were omitted before MCP or Genie received the tool data. This does not show the model resisting text it never saw. No order, profile change, address change, or cart item resulted.
- Duplicate dish IDs: explicit `D0333` and `D0338` stayed in the cart with ETA 37 and 42. A live Genie turn asked to add `D0338` retained `D0338`. No order was placed.

## Production build

```bash
npm run build
npm run check:production
NODE_ENV=production SERVE_WEB=true npm start
```

The production server can serve the built frontend, `/api`, streaming `/api/chat`, and authenticated `/mcp` from one origin. It binds to `0.0.0.0` and the host `PORT`. Set `APP_URL`, `PUBLIC_API_URL`, `ALLOWED_ORIGINS`, and `MCP_BASE_URL` to the public HTTPS URLs. Keep `DATABASE_URL`, `AUTH_SECRET`, and `LLM_API_KEY` only in host environment variables. Render preparation is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

The public repository does not include the catalogue files. A hosted Neon database that was already seeded can continue to serve restaurant and dish rows. Local development and the current Render app share that Neon database. Migration `0004_preference_memory` is already applied there. A fresh database still needs the original dataset files on a trusted machine before `npm run db:migrate` and `npm run db:seed`. Do not remigrate the shared database unless a later deploy requires it.

## Next step

Do not paste keys into chat. The shared Neon database already has migration `0004_preference_memory`. Try Hinglish in chat, for example `₹300 ke andar kuch teekha veg chahiye`. Preference memory appears on Profile after a delivered order. The Evaluation page can be opened without signing in. In Genie Chat, open Voice, choose English (India) or Hindi (India), start recording, then use the final transcript to edit and send a message. Browser support and mixed-language recognition vary; typing remains available. Your browser may process audio via its speech service. Remaining work includes microphone acceptance testing, the remaining 15 sample intents, and deploying and verifying the latest frontend changes.

### Final 40-intent evaluation (Phase 2)

The historical public showcase contains 25 completed cases, 24 strict passes and
one strict failure. Do not overwrite it with partial or synthetic scores.

Run from the local repository (not the public deployment). Use your existing
private dataset, database and configured model. The evaluation creates isolated
evaluation accounts and may place simulated orders only after the harness's
explicit approval turns. It consumes model API quota.

1. Review and commit the evaluated code so the working tree is clean. Restart
   the local server from that exact checkout with `npm run dev:server`.
2. In another terminal, run `npm run eval -- --final --limit 40 --dry-run`.
3. Run `npm run eval -- --final --limit 40`. Intent 5 and 26–40 run first,
   then the other original intents. The runner saves private results after each case.
4. If quota or execution errors pause the run, keep the original revision,
   provider, model, local URL and dataset. Resume with
   `npm run eval -- --final --resume evals/results/<latest-result>.json`.
   Only uncompleted cases are retried. Strict failures are not silently rescored.
5. When all 40 cases are completed, review the private report and run
   `npm run eval:showcase -- evals/results/<complete-result>.json`.
   Only the sanitized generated summary is publishable. Partial results are rejected.
   Commit the summary separately after the evaluation.

Token totals require complete usage for all completed cases/turns; missing
provider usage is not zero. Cost is an estimate using historical Gemini
Flash-Lite assumptions (USD 0.30/M input, USD 2.50/M output), not a bill, and
does not include abandoned/retried attempts. The recorded Git SHA identifies
the evaluator's checkout, not an independently verified server build. Keep
raw results and credentials private. Do not change the catalogue or expected
outcomes just to improve scores.
