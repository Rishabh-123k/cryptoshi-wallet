# Deploying cryptoshi to Fly.io

One Fly app, one machine, two processes:

- the **Node server** (Hono, port 4747), which serves the built web app and the `/api` routes;
- the **Python engine** (FastAPI via uvicorn) on `127.0.0.1:8787`, reachable only from inside the machine. The Node server proxies it.

Both are started by [`deploy/start.sh`](deploy/start.sh). If either one exits, the machine exits and Fly restarts it. The image is built from the [`Dockerfile`](Dockerfile) at the repo root, and [`fly.toml`](fly.toml) holds the config. All storage is Supabase Postgres (`DATABASE_URL`). Every secret is a Fly secret; nothing secret is copied into the image (see [`.dockerignore`](.dockerignore)).

> **Your local app is LIVE. The deployment must stay DRY_RUN.**
> Your local `idt/app/.env` can trade real mainnet funds. The public deployment never does:
> - `fly.toml` sets `DRY_RUN = "true"`;
> - `deploy/start.sh` refuses to boot if `DRY_RUN` is `false`;
> - the server prints a loud `DRY_RUN IS OFF` banner if it ever starts live;
> - `/api/demo-login` and `npm run demo:seed` refuse to expose or create the reviewer login on a live server.
>
> Never run `fly secrets set DRY_RUN=false`. Never copy your local `.env` into Fly.
>
> The deployment shares the Supabase database and the wallet signer key with your local app. So the reviewer account also exists in your local, live app. Don't sign in to it locally.

## 0. What you need

- A Supabase project with its connection string (see [`supabase/README.md`](supabase/README.md), steps 1 and 2). Use the **transaction pooler** URL on port 6543.
- The True Markets org API key JSON (the file `TM_KEY_FILE` points to in `idt/.env`).
- `idt/app/data/wallet-signer-key` and `idt/app/data/session-secret` from your machine.

## 1. Install flyctl and create the app

```sh
brew install flyctl
fly auth login
fly apps create cryptoshi          # if the name is taken, pick another and change `app` and APP_URL in fly.toml
```

`fly launch --no-deploy` also works, but it offers to rewrite `fly.toml`. Keep the one in the repo.

## 2. Set the secrets

Run these from the repo root. `"$(cat …)"` reads each value from the file without printing it.

**Required.** `start.sh` refuses to boot without these:

```sh
# Supabase transaction pooler URL. URL-encode special characters in the password.
fly secrets set --stage DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-us-east-1.pooler.supabase.com:6543/postgres'

# MUST be the key your existing customers' wallets were created with. A different key locks those wallets.
fly secrets set --stage WALLET_SIGNER_KEY="$(cat idt/app/data/wallet-signer-key)"

# The same value keeps everyone signed in across hosts. A new one (openssl rand -hex 32) signs everyone out.
fly secrets set --stage SESSION_SECRET="$(cat idt/app/data/session-secret)"

# The org API key file's whole JSON content. The Node server reads it directly; start.sh hands the engine a private temp copy.
fly secrets set --stage TM_API_KEY_JSON="$(cat /path/to/truemarkets-org-api-key-XXXX.json)"
```

**Reviewer demo** (recommended). The sign-in page shows this login while DRY_RUN is on:

```sh
fly secrets set --stage DEMO_EMAIL='reviewer@cryptoshi.demo' DEMO_PASSWORD="$(openssl rand -base64 12)"
fly secrets list    # shows names and digests only; keep the password in your password manager for the README
```

The password is shown **publicly** on the sign-in page and in the README. Never reuse a real password.

**Optional** engine keys. Without them the app works, and the features below are off or degraded:

| Secret | What it enables | Where to get it |
|---|---|---|
| `XAI_API_KEY`, `XAI_MODEL` (for example `grok-4.7`) | X (Grok) search that explains distribution shifts | console.x.ai, the same values as `idt/.env` |
| `SNOWFLAKE_ACCOUNT`, `SNOWFLAKE_USER`, `SNOWFLAKE_PASSWORD`, `SNOWFLAKE_WAREHOUSE`, `SNOWFLAKE_DATABASE`, `SNOWFLAKE_SCHEMA`, `SNOWFLAKE_ROLE` | Only a fallback store here. With `DATABASE_URL` set, the engine uses Postgres, so Cortex answers on `/ask` stay off. Leave unset | `idt/.env` |

Polymarket and Kalshi market data are public, so they need no keys.

**Not secrets.** These are already in `fly.toml` `[env]`: `DRY_RUN=true`, `API_PORT=4747`, `IDT_ENGINE_URL=http://127.0.0.1:8787`, `APP_URL=https://cryptoshi.fly.dev` (password reset links point here), `MAX_ORDER_USD=10`, `MAX_TOTAL_USD=50` and `IDT_STORE=auto`. `TM_TOKENS` keeps its default.

`--stage` stores the secrets without restarting anything. The first deploy picks them all up.

## 3. Migrate Supabase (and optionally copy the local customers)

Run these from your machine. They don't need Docker or psql:

```sh
cd idt/app
DATABASE_URL='postgresql://…6543/postgres' npm run db:migrate    # idempotent; prints only file names
DATABASE_URL='postgresql://…6543/postgres' npm run db:import     # optional: copies data/customers.json; prints counts only
cd ../..
```

Or paste `supabase/migrations/0001_init.sql` into the Supabase SQL editor. The import is optional: it copies your local accounts, which are real customers, so they could sign in to the public demo. There, DRY_RUN keeps them simulated. Skip it if you want the demo to hold only the reviewer.

## 4. Deploy

```sh
fly deploy --ha=false              # one machine: confirm tokens and prepared quotes live in server memory
fly status                         # one machine, state "started", health check "passing"
fly logs                           # expect "DRY_RUN is on" and "listening on :4747 (… org key file $TM_API_KEY_JSON)"
```

If a deploy ever creates two machines, run `fly scale count 1`.

## 5. Create the reviewer account

Signup provisions a real True Markets gateway user, with its Solana and EVM wallets. This is an outward-facing action, so you run it:

```sh
fly ssh console -C "sh -c 'cd /app/idt/app && npm run demo:seed'"
# → demo account created for DEMO_EMAIL (store: postgres); gateway wallets: ready
```

- Re-running it resets the password to `DEMO_PASSWORD` and signs out every open demo session. Use this if a reviewer changes the password.
- If it says `not ready`, run it again. Provisioning is idempotent.
- If the ssh session doesn't see the secrets (`set DEMO_EMAIL and DEMO_PASSWORD`), run it from your machine against the same database instead:
  ```sh
  cd idt/app && DRY_RUN=true DATABASE_URL='…' DEMO_EMAIL='…' DEMO_PASSWORD='…' npm run demo:seed
  ```
  This uses your local `data/wallet-signer-key`, which is the same key as `WALLET_SIGNER_KEY`. `DRY_RUN=true` on the command line overrides your live `.env`; the seed refuses to run without it.

### Decision for you: fund the demo wallet or not

A new reviewer wallet holds **$0**. The hackathon rules forbid fabricating activity or balances, and the app doesn't fake them. Choose one:

1. **Fund it with a few dollars** of USDC on Solana: send to the reviewer's Solana address on `/wallet`, or use `/add-funds`. Reviewers then see a real balance and real Gateway quotes. DRY_RUN still keeps every order simulated, so the funds can't be spent from the demo.
2. **Leave it empty.** Quotes that can't be priced for real (unfunded, or a stock restricted in the US) are priced from market data and labelled **simulated** in the ticket, Activity and the journal. The live-trade proof stays the Solana tx linked in the README.

Either way, put the login and your choice in `idt/app/README.md` (the "Live demo" row).

## 6. Verify

- [ ] `curl -s https://cryptoshi.fly.dev/api/health` returns `{"ok":true,"dry_run":true,"store":"postgres","engine":{"ok":true,"store":"postgres"}}`.
- [ ] `https://cryptoshi.fly.dev/login` shows the **Reviewer demo** hint, and signing in with it works.
- [ ] `/trade` shows the **Dry run: orders are journaled but never signed or sent** banner.
- [ ] A $5 buy (for example `/asset/AAPLX`, then Buy) settles as **simulated** and appears in `/activity` and `/journal` labelled simulated.
- [ ] `/markets` shows live prices, and the odds strip on an asset page loads (the engine is reachable).
- [ ] `fly logs` shows no `DRY_RUN IS OFF` banner and no `missing Fly secrets` line.

## 7. Roll back

```sh
fly releases --image               # lists every release with its image reference
fly deploy --ha=false --image registry.fly.io/cryptoshi:deployment-<previous id>
```

- **Emergency stop:** `fly scale count 0` stops serving at once. Bring it back with `fly scale count 1`.
- **A bad secret:** `fly secrets set NAME=…` or `fly secrets unset NAME`. Either restarts the machine.
- **The database:** the migration only adds (`IF NOT EXISTS`), so rolling back the app needs no schema rollback. To undo data, use Supabase's backups (Database, then Backups).
- **Taking the demo down:** `fly apps destroy cryptoshi`. The Supabase data and the gateway users stay.

## How it fits together

| File | Role |
|---|---|
| `Dockerfile` | Multi-stage: the Vite web build, production `node_modules`, the engine venv from `idt/requirements.txt`, then a `python:3.13-slim` runtime with the Node binary, running as a non-root user |
| `deploy/start.sh` | Refuses `DRY_RUN=false`, checks the required secrets, writes the engine's temp key file, and runs uvicorn plus the server with `wait -n` |
| `fly.toml` | Region `iad`, `shared-cpu-1x` with 1 GB, `force_https`, health check `GET /api/health`, `auto_stop_machines = "stop"`, `min_machines_running = 1` |
| `idt/app/server/routes/health.ts` | `GET /api/health` (always 200 while the server runs; reports dry run, the customer store and the engine's store) and `GET /api/demo-login` |
| `idt/app/server/demo-seed.ts` | `npm run demo:seed` |
| `idt/app/server/tm/apikey.ts` | `TM_API_KEY_JSON` wins over the `TM_API_KEY_PATH` file |
