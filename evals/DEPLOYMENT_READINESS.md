# Deployment readiness

Deployment has not started. This is an inspection, not a deploy.

## Current state

| Surface | Status | Notes |
| --- | --- | --- |
| Public frontend | not ready | Vite dev server proxies `/api` to localhost:3001. Production `vite preview` does not include that proxy. The UI calls relative `/api` paths and still documents `http://localhost:3001/mcp`. |
| Backend | local only | `apps/server` listens on `PORT` and serves `/api`, `/api/chat`, and `/mcp`. There is no HTTPS terminator, process manager, or host config in the repo. |
| Database | hosted already, not production-packaged | The app expects `DATABASE_URL`. Migrations and seed exist. Catalogue files are local and gitignored. |
| Remote `/mcp` | local only | MCP requires a bearer token. Genie calls `MCP_BASE_URL`, which defaults to localhost. |
| Evaluation endpoint | implemented locally | `POST /api/eval/token` is enabled by `EVAL_ENABLED`. |

## Required hosted configuration

- `DATABASE_URL`
- `AUTH_SECRET`
- `APP_URL`
- `PUBLIC_API_URL`
- `ALLOWED_ORIGINS`
- `LLM_PROVIDER`
- `LLM_MODEL`
- `LLM_API_KEY`
- `MCP_BASE_URL` pointing at the public `/mcp` URL
- `EVAL_ENABLED=true` for judging
- `CONFIRMATION_TTL_SECONDS`

## Steps before a public deploy

1. Choose a host that can run a persistent Node server and a static frontend, or serve both from one origin.
2. Build packages, server, and web assets.
3. Run migrations and seed the original catalogue on the hosted database.
4. Set CORS and `MCP_BASE_URL` to the public origins.
5. Put the frontend behind the same origin or a reverse proxy so `/api` reaches the backend.
6. Confirm `/api/health`, signup, chat, checkout, and authenticated `/mcp` from a fresh browser and an MCP client.
7. Keep `.env` and catalogue files out of the public repo unless publication is separately approved.

## Blockers

- No deployment target, Dockerfile, or host manifest is in the repo.
- Frontend production serving is not wired to a public API origin.
- MCP and Connect-page examples still use localhost.
- Catalogue JSON is required to seed, but those files are not in the public repository.
- A public Genie demo still needs a working provider key and enough quota. The local first evaluation batch later completed with the request limiter, but deployment itself has not been tested.
- The competition dataset and intents are local-only, which is correct for publication, but judges still need a seeded database.
