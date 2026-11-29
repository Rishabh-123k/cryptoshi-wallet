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
> **The demo is isolated from your real wallet and accounts.** It has its own Supabase project, its own fresh wallet signer key and its own session secret. It never holds your local `data/` files, your real accounts or your live signer key:
> - `fly.toml` lists your local signer's **public** key in `FORBIDDEN_SIGNER_PUBKEYS`, so the server refuses to boot if the live key is ever copied in, and `start.sh` refuses to boot while that list is empty;
> - `npm run db:import` refuses to run unless `CRYPTOSHI_IMPORT_CONFIRM=copy-real-accounts` is set. Never set it for the demo;
> - `npm run demo:seed` against a database refuses to run without an explicit `WALLET_SIGNER_KEY`, so it can't bind demo wallets to your local key.

## 0. What you need

- A **new Supabase project just for the demo** with its connection string (see [`supabase/README.md`](supabase/README.md), steps 1 and 2). Not the database your local app uses. Use the **transaction pooler** URL on port 6543.
- The True Markets org API key JSON (the file `TM_KEY_FILE` points to in `idt/.env`).
- Nothing from `idt/app/data/`. The demo gets a fresh signer key and session secret in step 2.

### Before anything else: forbid your live signer key on the demo

On your machine, print the **public** key of your local signer and paste it into `fly.toml`:

```sh
cd idt/app && npm run signer:pubkey     # one line: 02… or 03…, 66 hex characters. Never the private key.
```

Put that line in `fly.toml` under `[env]` as `FORBIDDEN_SIGNER_PUBKEYS = "02…"`. A public key isn't secret, so it can be committed. If this ever matches `WALLET_SIGNER_KEY`, the server refuses to start. `deploy/start.sh` also refuses to start while the value is empty.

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
# Supabase transaction pooler URL. URL-encode special characters in the password. The pooler host varies by
# project (aws-0-, aws-1-, aws-2-…): copy it from Connect in the dashboard, or run `supabase link` and read
# supabase/.temp/pooler-url.
fly secrets set --stage DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-us-east-1.pooler.supabase.com:6543/postgres'

# A FRESH signer key and session secret, only for the demo. Never your local idt/app/data/ files.
# The key is a P-256 private scalar as 64 hex characters, the format the server generates itself (tm/keys.ts).
# They're written to a private folder outside the repo, without being printed. Back the folder up to your
# password manager: the demo wallets are bound to this key, and losing it locks them.
mkdir -p ~/.cryptoshi-demo && chmod 700 ~/.cryptoshi-demo
( umask 077; node -e 'const e=require("node:crypto").createECDH("prime256v1");e.generateKeys();process.stdout.write(e.getPrivateKey("hex").padStart(64,"0"))' > ~/.cryptoshi-demo/wallet-signer-key )
( umask 077; openssl rand -hex 32 > ~/.cryptoshi-demo/session-secret )
fly secrets set --stage WALLET_SIGNER_KEY="$(cat ~/.cryptoshi-demo/wallet-signer-key)"
fly secrets set --stage SESSION_SECRET="$(cat ~/.cryptoshi-demo/session-secret)"

# Optional check that the demo key isn't your live one: the two lines must differ.
(cd idt/app && npm run -s signer:pubkey && WALLET_SIGNER_KEY="$(cat ~/.cryptoshi-demo/wallet-signer-key)" npm run -s signer:pubkey)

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

**Not secrets.** These are already in `fly.toml` `[env]`: `FORBIDDEN_SIGNER_PUBKEYS` (you filled it in above), `DRY_RUN=true`, `API_PORT=4747`, `IDT_ENGINE_URL=http://127.0.0.1:8787`, `APP_URL=https://cryptoshi.fly.dev` (password reset links point here), `MAX_ORDER_USD=10`, `MAX_TOTAL_USD=50` and `IDT_STORE=auto`. `TM_TOKENS` keeps its default.

`--stage` stores the secrets without restarting anything. The first deploy picks them all up.

## 3. Migrate the demo's Supabase project

Run this from your machine, with the **demo** project's URL. It doesn't need Docker or psql:

```sh
cd idt/app
DATABASE_URL='postgresql://…6543/postgres' npm run db:migrate    # idempotent; prints only file names
cd ../..
```

Or paste `supabase/migrations/0001_init.sql` into the Supabase SQL editor.

**Never run `npm run db:import` for the demo.** It copies your local accounts, which are real customers with live wallets, and it refuses to run without `CRYPTOSHI_IMPORT_CONFIRM=copy-real-accounts`. The demo holds only the reviewer account and whoever signs up there.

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
- If the ssh session doesn't see the secrets (`set DEMO_EMAIL and DEMO_PASSWORD`), run it from your machine against the **demo** database, passing the demo's own signer key and forbidding your live one:
  ```sh
  cd idt/app && DRY_RUN=true DATABASE_URL='…demo project…' DEMO_EMAIL='…' DEMO_PASSWORD='…' \
    WALLET_SIGNER_KEY="$(cat ~/.cryptoshi-demo/wallet-signer-key)" FORBIDDEN_SIGNER_PUBKEYS="$(npm run -s signer:pubkey)" \
    npm run demo:seed
  ```
  Values on the command line override your live `.env`. The seed refuses to run without `DRY_RUN=true`, and refuses a database without an explicit `WALLET_SIGNER_KEY`, so it never binds demo wallets to your local `data/wallet-signer-key`.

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
