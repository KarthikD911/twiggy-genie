# Deployment and operations

The existing [public demo](https://twiggy-genie-mv4l.onrender.com/) is deployed on Render. Render dashboard screenshots confirmed application/showcase commit `6c9921c` and later voice/documentation release `13f8315` on December 27, 2026. These are configuration notes for maintaining the service.

## Recommended shape

Serve the built frontend, Express API, streaming chat, and `/mcp` from one Render web service. That keeps browser calls on relative `/api` paths and avoids a separate frontend CORS setup.

The process binds to `0.0.0.0` and the host-provided `PORT`. Render’s default `PORT` is `10000`.

The already-seeded Neon database can supply catalogue rows even though the public repository excludes `restaurants.json`, `dishes.json`, and `intents.json`. Request-time catalogue reads use PostgreSQL. A new empty database still needs migrate and seed from a trusted machine that has the original dataset and `drizzle-kit`.

Local development and the current Render app share that Neon database. Migrations through `0005_cart_request_constraints` were previously applied there; the updated application uses those additive cart columns. Do not run another migration, rollback, or unrelated write against the shared database unless a later deploy actually needs it.

## Hosting configuration

The current demo uses a Render web service, an existing Neon database and a server-side Gemini API key. The free instance may sleep after inactivity. Keep credentials in the hosting environment, monitor provider quota, and verify availability before demonstrations. A custom hostname or paid plan is optional; no change of billing or database is required for routine redeployment.

## Initial deployment or redeployment

1. Run `npm run build` and `npm run check:production` locally.
2. Confirm the Neon database still has the seeded catalogue.
3. For a new environment, create a Render web service using Docker, `./Dockerfile`, and health check path `/health`. For the existing service, deploy the intended Git commit. `render.yaml` records the same single-service shape.
4. Set Render environment variables from `.env.example`. Use the public `https://<service>.onrender.com` origin for `APP_URL`, `PUBLIC_API_URL` and `ALLOWED_ORIGINS`; use `https://<service>.onrender.com/mcp` for `MCP_BASE_URL`. Keep `DATABASE_URL` pointed at the already-seeded Neon database.
5. Render builds the Dockerfile and starts `npm start`. Do not hardcode `PORT`; Render provides it.
6. Keep the host health check on `/health` or `/api/health`. Those endpoints return HTTP 503 when the database is not connected.
7. Verify in a fresh browser: home page, signup, search, cart, streamed chat, preview, and confirmation.
8. Verify an external MCP client against `https://<public-host>/mcp` with a bearer token.
9. Keep `.env`, catalogue files, and raw evaluation traces out of the public repository. The Docker image copies only the sanitized `evals/showcase-summary.json` file for the Evaluation page.

## Verification and operational limitations

The author confirmed the latest Render deployment and public updated Discover and simulated Orders pages. Earlier public checks covered health, live Gemini, and authenticated SDK-based MCP. For each new release, repeat a fresh-browser and external MCP smoke check before relying on that release. Earlier checks do not establish compatibility with every browser or external client.

The current free instance warns of 50-second-or-longer cold starts after inactivity. Continuous availability is not guaranteed by a successful deploy; monitor service health, database access and model quota throughout the judging period. Do not change billing without the owner’s decision.
