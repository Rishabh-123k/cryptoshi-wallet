# Supabase (Postgres) for cryptoshi

cryptoshi keeps everything that isn't a secret in one Postgres database:

- **Customer store** (Node, `idt/app/server/customers-pg.ts`): accounts, scrypt password hashes, session versions, reset-link hashes, watchlists, address books and jars.
- **Engine store** (Python, `idt/idt/store/postgres.py`): snapshots, contracts, shift events, X search runs, posts and the trade journal.

The schema is [`migrations/0001_init.sql`](migrations/0001_init.sql). It is idempotent (`IF NOT EXISTS` throughout), so running it twice is safe. Row level security is on for every table with **no policies**, and `anon`/`authenticated` lose all table privileges. The app connects server-side as the privileged `postgres` role, so the Supabase anon key exposes nothing.

Secrets never go in the database: the wallet signer key, the session secret and the True Markets API key stay in env vars or files on the server.

## 1. Create the project
1. Go to <https://supabase.com/dashboard>, then **New project**. Pick a region close to the Fly.io region you deploy to (for example `us-east-1` with Fly `iad`).
2. Set a strong database password and keep it in your password manager. Supabase shows it once.
3. When the project is ready, click **Connect** at the top of the dashboard.

## 2. Pick the connection string
Use the **Transaction pooler** string (Supavisor, port **6543**):

```
postgresql://postgres.<project-ref>:<db-password>@aws-0-<region>.pooler.supabase.com:6543/postgres
```

- This works from Fly.io (IPv4) and handles many short-lived connections. Both clients turn prepared statements off, which transaction pooling requires.
- The direct connection (`db.<ref>.supabase.co:5432`) also works, but it is IPv6-only unless you buy the IPv4 add-on.
- TLS is used automatically. Don't add `sslmode=disable`.
- URL-encode special characters in the password (`@` becomes `%40`, for example).

## 3. Run the migration
Choose one:

- **SQL editor:** in the dashboard, open **SQL Editor**, then **New query**. Paste the whole of `migrations/0001_init.sql` and click **Run**.
- **psql:** `psql "$DATABASE_URL" -f supabase/migrations/0001_init.sql`
- **npm** (no psql needed): `cd idt/app && DATABASE_URL='…' npm run db:migrate`

The engine also creates its own tables on first connect if they're missing, but run the migration anyway: it covers the customer tables and the RLS lock-down.

## 4. Copy the existing customers (one-off)
```sh
cd idt/app
DATABASE_URL='…' npm run db:import     # reads DATA_FILE, default data/customers.json
```

- It prints counts only, never emails, hashes or the URL.
- Customers already in the database (same id, email or external ref) are skipped, so a re-run is harmless.
- Password hashes, session versions, wallets, watchlists, contacts and jars carry over unchanged. Everyone keeps their password and stays signed in, provided `SESSION_SECRET` is the same.
- Outstanding reset links don't carry over (they were in memory).

## 5. Point the app at it
Set `DATABASE_URL` for **both** processes:

| Where | Variable | Effect |
|---|---|---|
| Node server (`idt/app/.env` or Fly secret) | `DATABASE_URL` | Customer store on Postgres. Unset: the JSON file at `DATA_FILE`. |
| Python engine (`idt/.env` or Fly secret) | `DATABASE_URL` | With `IDT_STORE=auto` (default): Postgres, then Snowflake, then SQLite. `IDT_STORE=postgres` pins it. |

`GET http://127.0.0.1:8787/internal/store` then reports `"store": "postgres"`.

On Fly.io, also set the server secrets as env vars, so they survive redeploys without a volume:

```sh
fly secrets set DATABASE_URL='…' SESSION_SECRET="$(cat idt/app/data/session-secret)" WALLET_SIGNER_KEY="$(cat idt/app/data/wallet-signer-key)"
```

- `WALLET_SIGNER_KEY` must be the key the existing customers' wallets were created with. If it's missing, a new key is generated and those wallets can no longer be signed for.
- The True Markets API key can be passed as `TM_API_KEY_JSON` (the key file's content). Without it, it's read from the file at `TM_API_KEY_PATH`.
- Keep `DRY_RUN` on for the public demo. The full Fly.io walkthrough is in [`DEPLOY.md`](../DEPLOY.md).

## Tests
- `npm test` runs the Postgres customer store on pg-mem (in memory).
- `.venv/bin/pytest` checks the engine SQL with a recording fake connection.
- To also run both against a real **throwaway** database, set `TEST_DATABASE_URL`:
  - Node: `TEST_DATABASE_URL=postgres://… npm test -- customers-pg`
  - Python: `TEST_DATABASE_URL=postgres://… .venv/bin/pytest tests/test_store_postgres.py`. It uses a temporary schema and drops it afterwards.
