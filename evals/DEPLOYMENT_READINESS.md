# Deployment readiness (historical pre-deployment snapshot)

This document preserves the earlier planning state, not current deployment status. The application was subsequently deployed on Render. See the [current deployment guide](../docs/DEPLOYMENT.md) and [README](../README.md). At the time this snapshot was written, deployment had not started and no hosting account had been created.

## State at the time of planning

| Surface | Status | Notes |
| --- | --- | --- |
| Public frontend | locally prepared | `npm run build` writes `apps/web/dist`. Production Express can serve that build when `SERVE_WEB=true`. The UI still calls `/api`. `VITE_API_BASE_URL` is available if the frontend is hosted separately. |
| Backend | locally prepared | Express listens on `HOST`/`PORT`, serves `/api`, streaming `/api/chat`, `/mcp`, `/api/health`, and `/health`. Health returns HTTP 503 when the database is not connected. |
| Database | hosted Neon already used locally | The app expects `DATABASE_URL`. Catalogue rows live in PostgreSQL after seed. The public repo still excludes the dataset files. |
| Remote `/mcp` | locally prepared | MCP still requires a bearer token. `MCP_BASE_URL` and `GET /api/public-config` expose the public URL. |
| Evaluation endpoint | implemented locally | `POST /api/eval/token` is enabled by `EVAL_ENABLED`. |
| Production deploy | not done | No public URL, HTTPS certificate, or host process has been verified. |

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
- `NODE_ENV=production`
- `SERVE_WEB=true` for a same-origin deploy
- `CONFIRMATION_TTL_SECONDS`

## Catalogue data without publishing the dataset

The competition JSON/CSV files stay out of the public repository. Search, menus, carts, and MCP tools read restaurants and dishes from PostgreSQL, not from those files at request time.

If the current Neon database is the one already seeded with 120 restaurants and 3,000 dishes, a deploy can keep using that database and does not need the catalogue files on the public host. A new empty database still needs a trusted machine that has the original dataset, then `npm run db:migrate` and `npm run db:seed`.

## Blockers recorded at the time of planning

- Choose a host and whether billing is acceptable.
- Set production secrets on the host, not in git.
- Confirm the hosted database still has the seeded catalogue.
- Verify HTTPS, CORS, streaming chat, and authenticated `/mcp` on the public URL.
- Keep enough Gemini quota for a public demo.
