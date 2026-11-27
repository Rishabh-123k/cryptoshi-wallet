---
name: cryptoshi-run
description: Start, check and test the cryptoshi app (idt/app web on 5173, Node API on 4747, Python engine on 8787). Use it to run the app, check that a change works, run tests or typechecks, or when a page shows API errors.
---

# Running cryptoshi

The stack lives in `idt/app`, with the Python engine in `idt/idt`.

| Process | Port | Command (run from `idt/app`) |
|---|---|---|
| Python engine (FastAPI) | 8787 | `npm run engine` (`../.venv/bin/uvicorn idt.api:app --port 8787`) |
| Node API (Hono, Tensho fork) | 4747 | `tsx watch server/index.ts` |
| Web (Vite + React 19 + Tailwind v4) | 5173 | `vite --config web/vite.config.ts`. It proxies `/api` to 4747 |

`npm run dev` starts all three together using concurrently.

## Check what is already running before you start anything
```sh
for p in 5173 4747 8787; do curl -s -o /dev/null -w "$p %{http_code}\n" http://localhost:$p/; done
```
- If 5173 returns 200, the dev stack is up. Don't start a second one: Vite would take 5174, which is a duplicate.
- 4747 returning 404 on `/` is normal.
- Never kill dev servers you did not start. The user may have them running.

## Verify a change
- Node and web: run `cd idt/app && npm test` (vitest), then `npm run typecheck`.
- Engine: run `cd idt && .venv/bin/pytest`.
- Visual check: pages behind auth need the user's signed-in browser session. Their default browser is signed in to localhost:5173. `open http://localhost:5173/<route>` opens it there.

## Safety rules (non-negotiable)
- The wallet trades **real mainnet funds**. `DRY_RUN` defaults to on (see `server/env.ts`). Never set `DRY_RUN=false` and never place a live order. Only the user flips it.
- The model never initiates orders. Keep TradeGuard, the per-order caps and the confirm tokens intact.
- From a US machine, every live stock order returns `country_restricted`. Under DRY_RUN these orders are simulated and labelled `simulated`.
- `idt/app/.env`, `.secrets/` and `data/` hold keys and customer records. Never print them or commit them.

## Routes
`/` (terminal), `/shifts`, `/ask`, `/markets`, `/asset/:symbol`, `/trade`, `/wallet`, `/send`, `/add-funds`, `/activity`, `/journal`, `/settings`. Check `web/src/main.tsx` for the current list.

Log every change in CHANGELOG.md (see the changelog skill).
