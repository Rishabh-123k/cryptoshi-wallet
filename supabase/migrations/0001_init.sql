-- cryptoshi: the whole schema, for Supabase Postgres (or any Postgres 14+).
-- Idempotent: every statement is IF NOT EXISTS (or harmless to repeat), so running it again is safe.
--
-- Access model: the Node server and the Python engine connect server-side with DATABASE_URL as a privileged
-- role (Supabase's "postgres" user). Row level security is ON for every table with NO policies, so the anon
-- and authenticated roles behind Supabase's public API (the anon key) can read or write nothing.
-- Secrets (the wallet signer key, the session secret, the True Markets API key) never live in this database.

-- ---------------------------------------------------------------------------------------------------------
-- Customer store (Node: server/customers-pg.ts)
-- ---------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS customers (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_salt text NOT NULL,          -- scrypt salt (hex); the plaintext password is never stored
  password_hash text NOT NULL,          -- scrypt(N=16384, r=8, p=1) hash (hex)
  external_ref_id text NOT NULL UNIQUE,
  user_id text,                         -- True Markets organization user, once seated
  wallets jsonb NOT NULL DEFAULT '[]'::jsonb,
  session_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customer_watchlist (
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  symbol text NOT NULL,
  added_at timestamptz NOT NULL,
  seq bigserial,
  PRIMARY KEY (customer_id, symbol)
);

CREATE TABLE IF NOT EXISTS customer_contacts (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  label text NOT NULL,
  address text NOT NULL,
  chain_family text NOT NULL CHECK (chain_family IN ('solana', 'evm')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  seq bigserial,
  UNIQUE (customer_id, address)
);

CREATE TABLE IF NOT EXISTS customer_jars (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  name text NOT NULL,
  emoji text,
  color text,
  target_cents bigint,
  target_date text,                     -- ISO date (YYYY-MM-DD), kept as the client sent it
  allocated_cents bigint NOT NULL DEFAULT 0 CHECK (allocated_cents >= 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  seq bigserial
);

-- Hashes of outstanding reset links (sha256 of the token). A usable token is never stored.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  issued_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS customer_watchlist_order ON customer_watchlist (customer_id, seq);
CREATE INDEX IF NOT EXISTS customer_contacts_order ON customer_contacts (customer_id, seq);
CREATE INDEX IF NOT EXISTS customer_jars_order ON customer_jars (customer_id, seq);
CREATE INDEX IF NOT EXISTS password_resets_customer ON password_resets (customer_id);

-- ---------------------------------------------------------------------------------------------------------
-- Engine store (Python: idt/idt/store/postgres.py, same tables as the SQLite and Snowflake stores)
-- ---------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS snapshots (
  snapshot_id text PRIMARY KEY, run_id text, asset text, resolution_date timestamptz, venue text,
  taken_at timestamptz, spot_price double precision, spot_json jsonb, curve_json jsonb, stats_json jsonb,
  coherence_score double precision, dropped_json jsonb, rules text, summary_text text, source text
);

CREATE TABLE IF NOT EXISTS contracts (
  snapshot_id text, venue text, market_id text, strike double precision, raw_bid double precision,
  raw_ask double precision, raw_mid double precision, fitted_prob double precision, volume double precision
);

CREATE TABLE IF NOT EXISTS shift_events (
  event_id text PRIMARY KEY, asset text, resolution_date timestamptz, venue text, window_start timestamptz,
  window_end timestamptz, prev_snapshot_id text, snapshot_id text, level double precision,
  d_median double precision, d_p_above_spot double precision, wasserstein double precision, reasons jsonb,
  summary_text text, xsearch_status text
);

CREATE TABLE IF NOT EXISTS xsearch_runs (
  run_id text PRIMARY KEY, asset text, window_start timestamptz, window_end timestamptz,
  search_from timestamptz, search_to timestamptz, query_mode text, handles jsonb, model text,
  grok_summary text, citations jsonb, raw_content text, error text, created_at timestamptz
);

CREATE TABLE IF NOT EXISTS posts (
  post_id text PRIMARY KEY, url text, author text, posted_at timestamptz, text text, text_source text,
  sentiment_json jsonb
);

CREATE TABLE IF NOT EXISTS event_posts (
  event_id text, post_id text, run_id text, query_mode text, in_window boolean
);

CREATE TABLE IF NOT EXISTS trades (
  trade_id text PRIMARY KEY, created_at timestamptz, asset text, side text, usd_amount double precision,
  quote_json jsonb, order_id text, status text, dry_run boolean, rationale text, snapshot_id text,
  event_id text, cited_post_ids jsonb, customer_id text, evidence_json jsonb, updated_at timestamptz,
  error text, symbol text, asset_class text, view_json jsonb, view_outcome_json jsonb
);

CREATE INDEX IF NOT EXISTS snapshots_asset ON snapshots (asset, taken_at);
CREATE INDEX IF NOT EXISTS contracts_snapshot ON contracts (snapshot_id);
CREATE INDEX IF NOT EXISTS events_asset ON shift_events (asset, window_end);
CREATE INDEX IF NOT EXISTS event_posts_event ON event_posts (event_id);
CREATE INDEX IF NOT EXISTS trades_customer ON trades (customer_id, created_at);

-- ---------------------------------------------------------------------------------------------------------
-- Lock the public API out: RLS on, no policies; and no table privileges for anon / authenticated.
-- ---------------------------------------------------------------------------------------------------------

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_watchlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_jars ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shift_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE xsearch_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE trades ENABLE ROW LEVEL SECURITY;

-- The anon / authenticated roles exist on Supabase only; skip this on a plain Postgres.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON customers, customer_watchlist, customer_contacts, customer_jars, password_resets, '
                     'snapshots, contracts, shift_events, xsearch_runs, posts, event_posts, trades FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
    END IF;
  END LOOP;
END
$$;
