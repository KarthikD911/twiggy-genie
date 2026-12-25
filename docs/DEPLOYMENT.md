# Deployment plan

This plan prepares a public demo on Render. It does not deploy anything by itself.

## Recommended shape

Serve the built frontend, Express API, streaming chat, and `/mcp` from one Render web service. That keeps browser calls on relative `/api` paths and avoids a separate frontend CORS setup.

The process binds to `0.0.0.0` and the host-provided `PORT`. Render’s default `PORT` is `10000`.

The already-seeded Neon database can supply catalogue rows even though the public repository excludes `restaurants.json`, `dishes.json`, and `intents.json`. Request-time catalogue reads use PostgreSQL. A new empty database still needs migrate and seed from a trusted machine that has the original dataset and `drizzle-kit`.

Local development and the current Render app share that Neon database. Migration `0004_preference_memory` is already applied there. The additive columns were reported as backward-compatible with the deployed `a642ba6` code. Do not run another migration, rollback, or unrelated write against the shared database unless a later deploy actually needs it.

## Decisions you need to make

1. Render account and compute plan. The free plan can sleep. Competition judging needs a URL that stays up.
2. Payment: a paid Render plan or another always-on host may be required.
3. Database: keep the current Neon project, or create a new one and reseed from a machine that has the original dataset.
4. Gemini API: keep the current key and quota, or decide whether billing is acceptable. Do not paste the key into chat.
5. Public hostname: the host’s default HTTPS URL is enough unless you want a custom domain.

## Steps

1. Run `npm run build` and `npm run check:production` locally.
2. Confirm the Neon database still has the seeded catalogue.
3. Create the Render web service only after you choose the account and payment options. Use Docker, `./Dockerfile`, and health check path `/health`. `render.yaml` records the same single-service shape.
4. Set Render environment variables from `.env.example`. Use the public `https://<service>.onrender.com` origin for `APP_URL`, `PUBLIC_API_URL`, `ALLOWED_ORIGINS`, and `MCP_BASE_URL`. Keep `DATABASE_URL` pointed at the already-seeded Neon database.
5. Render builds the Dockerfile and starts `npm start`. Do not hardcode `PORT`; Render provides it.
6. Keep the host health check on `/health` or `/api/health`. Those endpoints return HTTP 503 when the database is not connected.
7. Verify in a fresh browser: home page, signup, search, cart, streamed chat, preview, and confirmation.
8. Verify an external MCP client against `https://<public-host>/mcp` with a bearer token.
9. Keep `.env`, catalogue files, and raw evaluation traces out of the public repository. The Docker image copies only the sanitized `evals/showcase-summary.json` file for the Evaluation page.

## Not verified yet

- A public HTTPS URL
- Host health checks
- Production CORS on a real frontend origin
- Live Gemini chat on the deployed server
- MCP Inspector against a public `/mcp` URL
