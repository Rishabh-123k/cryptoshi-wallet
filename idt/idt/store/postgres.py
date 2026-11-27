"""Postgres (Supabase) persistence with the same tables and functions as the SQLite and Snowflake stores.

Connects with DATABASE_URL (Supabase's pooled "transaction" URL works: prepared statements are off, which
transaction pooling requires). Timestamps are timestamptz (returned as UTC datetimes), JSON is jsonb (returned
decoded), booleans are booleans. Like SQLite there is no Cortex here: embed_pending is a no-op, the search_*
functions rank without embeddings (sim is None), and complete raises CortexUnavailable.

The schema is supabase/migrations/0001_init.sql; ensure_schema applies the engine half of it (idempotent), so the
engine also works on a database that hasn't been migrated by hand. Every table gets row level security with no
policies: only the server-side role behind DATABASE_URL can read it, never Supabase's anon key.
"""
from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator

from idt import config
from idt.store.common import (LIVE_TRADE_STATUSES_EXCLUDED, STAT_KEYS, CortexUnavailable,  # noqa: F401
                              StoreUnavailable, new_id, snapshot_text)

try:
    import psycopg
    from psycopg.rows import dict_row
    from psycopg.types.json import Jsonb
except ImportError:  # pragma: no cover - the engine still runs on SQLite/Snowflake without it
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]

    def Jsonb(v):  # type: ignore[no-redef]
        return v

log = logging.getLogger(__name__)

NAME = "postgres"

TABLES = ("snapshots", "contracts", "shift_events", "xsearch_runs", "posts", "event_posts", "trades")

DDL = [
    """CREATE TABLE IF NOT EXISTS snapshots (
  snapshot_id text PRIMARY KEY, run_id text, asset text, resolution_date timestamptz, venue text,
  taken_at timestamptz, spot_price double precision, spot_json jsonb, curve_json jsonb, stats_json jsonb,
  coherence_score double precision, dropped_json jsonb, rules text, summary_text text, source text
)""",
    """CREATE TABLE IF NOT EXISTS contracts (
  snapshot_id text, venue text, market_id text, strike double precision, raw_bid double precision,
  raw_ask double precision, raw_mid double precision, fitted_prob double precision, volume double precision
)""",
    """CREATE TABLE IF NOT EXISTS shift_events (
  event_id text PRIMARY KEY, asset text, resolution_date timestamptz, venue text, window_start timestamptz,
  window_end timestamptz, prev_snapshot_id text, snapshot_id text, level double precision,
  d_median double precision, d_p_above_spot double precision, wasserstein double precision, reasons jsonb,
  summary_text text, xsearch_status text
)""",
    """CREATE TABLE IF NOT EXISTS xsearch_runs (
  run_id text PRIMARY KEY, asset text, window_start timestamptz, window_end timestamptz,
  search_from timestamptz, search_to timestamptz, query_mode text, handles jsonb, model text,
  grok_summary text, citations jsonb, raw_content text, error text, created_at timestamptz
)""",
    """CREATE TABLE IF NOT EXISTS posts (
  post_id text PRIMARY KEY, url text, author text, posted_at timestamptz, text text, text_source text,
  sentiment_json jsonb
)""",
    """CREATE TABLE IF NOT EXISTS event_posts (
  event_id text, post_id text, run_id text, query_mode text, in_window boolean
)""",
    """CREATE TABLE IF NOT EXISTS trades (
  trade_id text PRIMARY KEY, created_at timestamptz, asset text, side text, usd_amount double precision,
  quote_json jsonb, order_id text, status text, dry_run boolean, rationale text, snapshot_id text,
  event_id text, cited_post_ids jsonb, customer_id text, evidence_json jsonb, updated_at timestamptz,
  error text, symbol text, asset_class text, view_json jsonb, view_outcome_json jsonb
)""",
    "CREATE INDEX IF NOT EXISTS snapshots_asset ON snapshots (asset, taken_at)",
    "CREATE INDEX IF NOT EXISTS contracts_snapshot ON contracts (snapshot_id)",
    "CREATE INDEX IF NOT EXISTS events_asset ON shift_events (asset, window_end)",
    "CREATE INDEX IF NOT EXISTS event_posts_event ON event_posts (event_id)",
    "CREATE INDEX IF NOT EXISTS trades_customer ON trades (customer_id, created_at)",
    *(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY" for t in TABLES),
]

_local = threading.local()
_schema_lock = threading.Lock()
_schema_ready: set[str] = set()


def configured() -> bool:
    return bool(config.DATABASE_URL)


def ts(v: Any) -> datetime | None:
    """A timestamp as an aware UTC datetime (ISO strings are parsed; naive values are taken as UTC)."""
    if v is None:
        return None
    if isinstance(v, str):
        v = datetime.fromisoformat(v.replace("Z", "+00:00"))
    if v.tzinfo is None:
        v = v.replace(tzinfo=timezone.utc)
    return v.astimezone(timezone.utc)


def now() -> datetime:
    return datetime.now(timezone.utc)


def _connect_new():
    if psycopg is None:
        raise StoreUnavailable("Postgres store needs psycopg: pip install 'psycopg[binary]'")
    if not configured():
        raise StoreUnavailable("Postgres isn't configured (DATABASE_URL unset)")
    try:
        # prepare_threshold=None: no server-side prepared statements, which a transaction pooler can't keep.
        return psycopg.connect(config.DATABASE_URL, autocommit=True, row_factory=dict_row, prepare_threshold=None,
                               connect_timeout=config.PG_CONNECT_TIMEOUT)
    except Exception as e:  # noqa: BLE001 - auth, DNS, network and TLS errors alike
        # The message can include the host but never the password; drop everything after the first line.
        raise StoreUnavailable(f"Postgres connection failed: {str(e).splitlines()[0] if str(e) else type(e).__name__}") from e


def connect():
    """This thread's connection (one per thread, like the SQLite store)."""
    conn = getattr(_local, "conn", None)
    if conn is None or conn.closed or conn.broken:
        conn = _connect_new()
        _local.conn = conn
        with _schema_lock:
            if config.DATABASE_URL not in _schema_ready:
                _ensure(conn)
                _schema_ready.add(config.DATABASE_URL)
    return conn


def _drop() -> None:
    conn = getattr(_local, "conn", None)
    _local.conn = None
    if conn is not None:
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass


def _ensure(conn) -> None:
    for stmt in DDL:
        try:
            conn.execute(stmt)
        except psycopg.errors.InsufficientPrivilege as e:  # a non-owner role: the migration was run by hand
            log.warning("Postgres schema statement skipped (%s): %s", e.sqlstate, stmt.split("(")[0].strip())
        except psycopg.errors.UniqueViolation:  # another process created the same table at the same moment
            pass


def probe() -> None:
    with _cursor() as cur:
        cur.execute("SELECT 1")


def ensure_schema() -> None:
    _ensure(connect())


@contextmanager
def _cursor() -> Iterator[Any]:
    conn = connect()
    try:
        with conn.cursor() as cur:
            yield cur
    except psycopg.OperationalError as e:
        _drop()
        raise StoreUnavailable(f"Postgres connection lost: {str(e).splitlines()[0] if str(e) else e}") from e


@contextmanager
def tx() -> Iterator[Any]:
    conn = connect()
    try:
        with conn.transaction():
            with conn.cursor() as cur:
                yield cur
    except psycopg.OperationalError as e:
        _drop()
        raise StoreUnavailable(f"Postgres connection lost: {str(e).splitlines()[0] if str(e) else e}") from e


def _decode(v: Any) -> Any:
    if isinstance(v, datetime):
        return v.astimezone(timezone.utc) if v.tzinfo else v.replace(tzinfo=timezone.utc)
    return v


def query(sql: str, params: Any = ()) -> list[dict]:
    with _cursor() as cur:
        cur.execute(sql, tuple(params or ()))
        rows = cur.fetchall() if cur.description else []
    return [{k.lower(): _decode(v) for k, v in r.items()} for r in rows]


def _j(v: Any) -> Any:
    return Jsonb(v)


def insert_snapshots(run_id: str, items: list[tuple[str, dict]], spot: dict | None, taken_at: datetime,
                     source: str = "live") -> None:
    if not items:
        return
    spot_json = {k: v for k, v in (spot or {}).items() if k != "quotes"}
    mid = spot["mid"] if spot else None
    with tx() as c:
        c.executemany(
            """INSERT INTO snapshots (snapshot_id, run_id, asset, resolution_date, venue, taken_at, spot_price,
                   spot_json, curve_json, stats_json, coherence_score, dropped_json, rules, summary_text, source)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            [(sid, run_id, d["asset"], ts(d["resolution_at"]), d["venue"], ts(taken_at), mid, _j(spot_json),
              _j(d["points"]), _j({k: d[k] for k in STAT_KEYS}), d["coherence_score"], _j(d["dropped"]), d["rules"],
              snapshot_text({**d, "spot_mid": mid}, taken_at), source) for sid, d in items],
        )
        c.executemany(
            """INSERT INTO contracts (snapshot_id, venue, market_id, strike, raw_bid, raw_ask, raw_mid, fitted_prob,
                   volume) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            [(sid, d["venue"], ",".join(p["market_ids"]), p["strike"], p["bid"], p["ask"], p["raw"], p["fitted"],
              p["volume"]) for sid, d in items for p in d["points"]],
        )


def latest_live_run(asset: str) -> dict | None:
    rows = query("""SELECT run_id, MAX(taken_at) AS taken_at FROM snapshots
                    WHERE asset = %s AND COALESCE(source, 'live') = 'live'
                    GROUP BY run_id ORDER BY taken_at DESC LIMIT 1""", (asset,))
    return {"run_id": rows[0]["run_id"], "taken_at": rows[0]["taken_at"].isoformat()} if rows else None


SNAPSHOT_COLS = ("snapshot_id, run_id, asset, resolution_date, venue, taken_at, spot_price, spot_json, curve_json, "
                 "stats_json, coherence_score, dropped_json, rules, summary_text, source")


def load_snapshot(snapshot_id: str) -> dict | None:
    rows = query(f"SELECT {SNAPSHOT_COLS} FROM snapshots WHERE snapshot_id = %s", (snapshot_id,))
    return _snapshot_payload(rows[0]) if rows else None


def latest_snapshots(asset: str) -> list[dict]:
    rows = query(
        f"""SELECT {SNAPSHOT_COLS} FROM (
                SELECT {SNAPSHOT_COLS}, ROW_NUMBER() OVER (PARTITION BY venue, resolution_date
                                                          ORDER BY taken_at DESC) AS rn
                FROM snapshots WHERE asset = %s AND COALESCE(source, 'live') = 'live' AND resolution_date > %s) ranked
            WHERE rn = 1""",
        (asset, now()),
    )
    return [_snapshot_payload(r) for r in rows]


def _snapshot_payload(r: dict) -> dict:
    stats = r["stats_json"] or {}
    return {
        "snapshot_id": r["snapshot_id"], "run_id": r.get("run_id"), "asset": r["asset"], "venue": r["venue"],
        "resolution_at": r["resolution_date"].isoformat(), "taken_at": r["taken_at"].isoformat(),
        "spot": r["spot_json"], "points": r["curve_json"], "coherence_score": r["coherence_score"],
        "dropped": r["dropped_json"], "rules": r.get("rules"), "source": r.get("source") or "live", **stats,
    }


def insert_shift_event(e: dict) -> None:
    with tx() as c:
        c.execute(
            """INSERT INTO shift_events (event_id, asset, resolution_date, venue, window_start, window_end,
                   prev_snapshot_id, snapshot_id, level, d_median, d_p_above_spot, wasserstein, reasons,
                   summary_text, xsearch_status) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (e["event_id"], e["asset"], ts(e["resolution_at"]), e["venue"], ts(e["window_start"]),
             ts(e["window_end"]), e["prev_snapshot_id"], e["snapshot_id"], e["level"], e["d_median"],
             e["d_p_above_spot"], e["wasserstein"], _j(e["reasons"]), e["summary_text"], e["xsearch_status"]),
        )


def set_xsearch_status(event_ids: list[str], status: str) -> None:
    if not event_ids:
        return
    with tx() as c:
        c.execute("UPDATE shift_events SET xsearch_status = %s WHERE event_id = ANY(%s)", (status, list(event_ids)))


def insert_xsearch_run(run: dict) -> None:
    with tx() as c:
        c.execute(
            """INSERT INTO xsearch_runs (run_id, asset, window_start, window_end, search_from, search_to, query_mode,
                   handles, model, grok_summary, citations, raw_content, error, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (run["run_id"], run["asset"], ts(run["window_start"]), ts(run["window_end"]), ts(run["search_from"]),
             ts(run["search_to"]), run["query_mode"], _j(run.get("handles")), run["model"], run.get("grok_summary"),
             _j(run.get("citations", [])), run.get("raw_content"), run.get("error"), now()),
        )


def upsert_posts(posts: list[dict]) -> None:
    if not posts:
        return
    with tx() as c:
        c.executemany(
            """INSERT INTO posts (post_id, url, author, posted_at, text, text_source)
               VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (post_id) DO NOTHING""",
            [(p["post_id"], p["url"], p.get("author"), ts(p["posted_at"]), p.get("text"), p["text_source"])
             for p in posts],
        )


def link_event_posts(rows: list[tuple[str, str, str, str, bool]]) -> None:
    if not rows:
        return
    with tx() as c:
        c.executemany("INSERT INTO event_posts (event_id, post_id, run_id, query_mode, in_window) "
                      "VALUES (%s, %s, %s, %s, %s)", [(e, p, r, m, bool(w)) for e, p, r, m, w in rows])


def delete_backfill() -> None:
    backfill = "SELECT snapshot_id FROM snapshots WHERE source = 'backfill'"
    with tx() as c:
        c.execute(f"DELETE FROM event_posts WHERE event_id IN (SELECT event_id FROM shift_events WHERE snapshot_id IN ({backfill}))")
        c.execute(f"DELETE FROM shift_events WHERE snapshot_id IN ({backfill})")
        c.execute(f"DELETE FROM contracts WHERE snapshot_id IN ({backfill})")
        c.execute("DELETE FROM snapshots WHERE source = 'backfill'")


def count_backfill() -> int:
    return int(query("SELECT COUNT(*) AS n FROM snapshots WHERE source = 'backfill'")[0]["n"])


def event_post_sentiment(event_ids: list[str]) -> list[dict]:
    if not event_ids:
        return []
    return query(
        """SELECT ep.event_id, ep.query_mode, ep.in_window, p.post_id, p.sentiment_json
           FROM event_posts ep JOIN posts p ON p.post_id = ep.post_id
           WHERE ep.event_id = ANY(%s) AND p.text IS NOT NULL""",
        (list(event_ids),),
    )


def embed_pending() -> None:
    """No Cortex here: rows stay unembedded and unscored (search ranks without similarity)."""


def insert_trade(t: dict) -> None:
    n = now()
    with tx() as c:
        c.execute(
            """INSERT INTO trades (trade_id, created_at, updated_at, customer_id, asset, side, usd_amount, quote_json,
                   order_id, status, dry_run, rationale, snapshot_id, event_id, cited_post_ids, evidence_json,
                   symbol, asset_class, view_json)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (t["trade_id"], n, n, t["customer_id"], t["asset"], t["side"], t["usd_amount"], _j(t.get("quote")),
             t.get("order_id"), t["status"], bool(t["dry_run"]), t.get("rationale"), t.get("snapshot_id"),
             t.get("event_id"), _j(t.get("cited_post_ids", [])), _j(t.get("evidence")), t.get("symbol"),
             t.get("asset_class"), _j(t.get("view"))),
        )


def update_trade(trade_id: str, status: str, order_id: str | None = None, error: str | None = None) -> None:
    with tx() as c:
        c.execute("""UPDATE trades SET status = %s, order_id = COALESCE(%s::text, order_id),
                         error = COALESCE(%s::text, error), updated_at = %s WHERE trade_id = %s""",
                  (status, order_id, error, now(), trade_id))


def set_view_outcome(trade_id: str, outcome: dict) -> None:
    with tx() as c:
        c.execute("UPDATE trades SET view_outcome_json = %s WHERE trade_id = %s", (_j(outcome), trade_id))


def live_trades_total_usd() -> float:
    rows = query("SELECT COALESCE(SUM(usd_amount), 0) AS total FROM trades "
                 "WHERE dry_run = false AND NOT (status = ANY(%s))", (list(LIVE_TRADE_STATUSES_EXCLUDED),))
    return float(rows[0]["total"])


def snapshot_meta(snapshot_id: str) -> dict | None:
    rows = query("SELECT snapshot_id, asset, run_id, COALESCE(source, 'live') AS source FROM snapshots "
                 "WHERE snapshot_id = %s", (snapshot_id,))
    return rows[0] if rows else None


def journal(customer_id: str, limit: int = 100) -> list[dict]:
    return query(
        """WITH latest AS (
               SELECT asset, venue, resolution_date, snapshot_id, taken_at, curve_json FROM (
                   SELECT asset, venue, resolution_date, snapshot_id, taken_at, curve_json,
                          ROW_NUMBER() OVER (PARTITION BY asset, venue, resolution_date ORDER BY taken_at DESC) AS rn
                   FROM snapshots WHERE COALESCE(source, 'live') = 'live') ranked
               WHERE rn = 1)
           SELECT t.trade_id, t.created_at, t.updated_at, t.asset, t.side, t.usd_amount, t.quote_json, t.order_id,
                  t.status, t.dry_run, t.rationale, t.snapshot_id, t.event_id, t.cited_post_ids, t.evidence_json, t.error,
                  t.symbol, t.asset_class, t.view_json, t.view_outcome_json,
                  s.venue, s.resolution_date, s.taken_at AS snapshot_taken_at,
                  s.stats_json -> 'p_above_spot' AS trade_p,
                  l.snapshot_id AS latest_snapshot_id, l.taken_at AS latest_taken_at, l.curve_json AS latest_curve
           FROM trades t
           LEFT JOIN snapshots s ON s.snapshot_id = t.snapshot_id
           LEFT JOIN latest l ON l.asset = s.asset AND l.venue = s.venue AND l.resolution_date = s.resolution_date
                AND l.taken_at > s.taken_at
           WHERE t.customer_id = %s
           ORDER BY t.created_at DESC LIMIT %s""",
        (customer_id, int(limit)),
    )


def shift_event_exists(event_id: str, asset: str) -> bool:
    return bool(query("SELECT 1 FROM shift_events WHERE event_id = %s AND asset = %s", (event_id, asset)))


def latest_event(asset: str) -> dict | None:
    since = now() - timedelta(hours=24)
    rows = query(
        """SELECT e.event_id, e.venue, e.resolution_date, e.window_start, e.window_end, e.level, e.reasons,
                  e.xsearch_status, s0.curve_json AS prev_curve, s1.curve_json AS now_curve, s1.source
           FROM shift_events e
           JOIN snapshots s0 ON s0.snapshot_id = e.prev_snapshot_id
           JOIN snapshots s1 ON s1.snapshot_id = e.snapshot_id
           WHERE e.asset = %s AND e.window_end > %s
           ORDER BY COALESCE(e.xsearch_status = 'done', false) DESC, e.window_end DESC LIMIT 1""",
        (asset, since),
    )
    return rows[0] if rows else None


def event_top_posts(event_id: str, limit: int = 4) -> list[dict]:
    return query(
        """SELECT DISTINCT p.post_id, p.url, p.author, p.posted_at, p.text, ep.in_window, p.sentiment_json
           FROM event_posts ep JOIN posts p ON p.post_id = ep.post_id
           WHERE ep.event_id = %s AND p.text IS NOT NULL
           ORDER BY ep.in_window DESC NULLS LAST, p.posted_at DESC NULLS LAST LIMIT %s""",
        (event_id, int(limit)),
    )


def list_shift_rows(asset: str, since: datetime) -> list[dict]:
    return query(
        """SELECT e.event_id, e.asset, e.venue, e.resolution_date, e.window_start, e.window_end, e.level,
                  e.d_median, e.d_p_above_spot, e.wasserstein, e.reasons, e.xsearch_status, s1.source,
                  s0.stats_json -> 'quantiles' AS prev_q, s1.stats_json -> 'quantiles' AS now_q,
                  s0.curve_json AS prev_curve, s1.curve_json AS now_curve,
                  (SELECT COUNT(DISTINCT post_id) FROM event_posts ep WHERE ep.event_id = e.event_id) AS n_posts
           FROM shift_events e
           JOIN snapshots s0 ON s0.snapshot_id = e.prev_snapshot_id
           JOIN snapshots s1 ON s1.snapshot_id = e.snapshot_id
           WHERE e.asset = %s AND e.window_end >= %s
           ORDER BY e.window_end DESC""",
        (asset, ts(since)),
    )


def shift_event(event_id: str) -> dict | None:
    rows = query("""SELECT event_id, asset, resolution_date, venue, window_start, window_end, prev_snapshot_id,
                           snapshot_id, level, d_median, d_p_above_spot, wasserstein, reasons, summary_text,
                           xsearch_status
                    FROM shift_events WHERE event_id = %s""", (event_id,))
    return rows[0] if rows else None


def event_links(event_id: str) -> list[dict]:
    return query(
        """SELECT ep.query_mode, ep.in_window, ep.run_id, p.post_id, p.url, p.author, p.posted_at, p.text, p.text_source,
                  p.sentiment_json
           FROM event_posts ep JOIN posts p ON p.post_id = ep.post_id
           WHERE ep.event_id = %s ORDER BY p.posted_at""",
        (event_id,),
    )


def xsearch_runs(run_ids: list[str]) -> list[dict]:
    if not run_ids:
        return []
    return query(
        """SELECT run_id, query_mode, model, grok_summary, search_from, search_to, handles, error,
                  CASE WHEN citations IS NULL THEN NULL
                       WHEN jsonb_typeof(citations) = 'array' THEN jsonb_array_length(citations) ELSE 0 END AS n_citations
           FROM xsearch_runs WHERE run_id = ANY(%s)""",
        (list(run_ids),),
    )


def search_events(text: str, assets: list[str], start: datetime, end: datetime, venue: str | None,
                  limit: int) -> list[dict]:
    """Shift events in the window, biggest probability move first (no embeddings, so sim is None)."""
    venue_sql = "AND e.venue = %s" if venue else ""
    return query(
        f"""SELECT e.event_id, e.asset, e.venue, e.resolution_date, e.window_start, e.window_end, e.level,
                   e.d_median, e.d_p_above_spot, e.wasserstein, e.reasons, e.prev_snapshot_id, e.snapshot_id,
                   e.xsearch_status, s1.source,
                   s0.stats_json -> 'quantiles' AS prev_q, s1.stats_json -> 'quantiles' AS now_q,
                   s0.curve_json AS prev_curve, s1.curve_json AS now_curve, NULL AS sim
            FROM shift_events e
            JOIN snapshots s0 ON s0.snapshot_id = e.prev_snapshot_id
            JOIN snapshots s1 ON s1.snapshot_id = e.snapshot_id
            WHERE e.asset = ANY(%s) AND e.window_end BETWEEN %s AND %s {venue_sql}
            ORDER BY ABS(e.d_p_above_spot) DESC NULLS LAST
            LIMIT %s""",
        (list(assets), ts(start), ts(end), *([venue] if venue else []), int(limit)),
    )


def search_posts(text: str, assets: list[str], start: datetime, end: datetime, event_ids: list[str],
                 posted_from: datetime, limit: int) -> list[dict]:
    """Posts linked to the window's shifts, in-window and newest first (no embeddings, so sim is None)."""
    scope = "ep.event_id = ANY(%s)" if event_ids else "e.asset = ANY(%s) AND e.window_end BETWEEN %s AND %s"
    scope_params = (list(event_ids),) if event_ids else (list(assets), ts(start), ts(end))
    return query(
        f"""WITH linked AS (
                SELECT ep.post_id, jsonb_agg(DISTINCT ep.query_mode) AS modes, bool_or(ep.in_window) AS in_window,
                       jsonb_agg(DISTINCT ep.event_id) AS event_ids
                FROM event_posts ep JOIN shift_events e ON e.event_id = ep.event_id
                WHERE {scope}
                GROUP BY ep.post_id)
            SELECT p.post_id, p.url, p.author, p.posted_at, p.text, p.text_source, l.modes, l.in_window, l.event_ids,
                   p.sentiment_json, NULL AS sim
            FROM posts p JOIN linked l ON l.post_id = p.post_id
            WHERE p.text IS NOT NULL AND p.posted_at BETWEEN %s AND %s
            ORDER BY l.in_window DESC NULLS LAST, p.posted_at DESC NULLS LAST
            LIMIT %s""",
        (*scope_params, ts(posted_from), ts(end), int(limit)),
    )


def complete(prompt: str) -> str:
    raise CortexUnavailable("Snowflake Cortex (AI_COMPLETE) is unavailable while the store runs on Postgres")
