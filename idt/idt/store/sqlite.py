"""SQLite persistence with the same tables and functions as the Snowflake store.

The fallback when Snowflake can't be reached. Timestamps are stored as fixed-width UTC ISO strings (so they
compare as text), JSON as text, booleans as 0/1. There is no Cortex here: embed_pending is a no-op, the
search_* functions rank without embeddings (sim is None), and complete raises CortexUnavailable.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from idt import config
from idt.store.common import (LIVE_TRADE_STATUSES_EXCLUDED, STAT_KEYS, CortexUnavailable,  # noqa: F401
                              StoreUnavailable, new_id, snapshot_text)

NAME = "sqlite"

DDL = [
    """CREATE TABLE IF NOT EXISTS SNAPSHOTS (
        snapshot_id TEXT PRIMARY KEY, run_id TEXT, asset TEXT, resolution_date TEXT, venue TEXT, taken_at TEXT,
        spot_price REAL, spot_json TEXT, curve_json TEXT, stats_json TEXT, coherence_score REAL, dropped_json TEXT,
        rules TEXT, summary_text TEXT, embedding BLOB, source TEXT)""",
    """CREATE TABLE IF NOT EXISTS CONTRACTS (
        snapshot_id TEXT, venue TEXT, market_id TEXT, strike REAL, raw_bid REAL, raw_ask REAL, raw_mid REAL,
        fitted_prob REAL, volume REAL)""",
    """CREATE TABLE IF NOT EXISTS SHIFT_EVENTS (
        event_id TEXT PRIMARY KEY, asset TEXT, resolution_date TEXT, venue TEXT, window_start TEXT, window_end TEXT,
        prev_snapshot_id TEXT, snapshot_id TEXT, level REAL, d_median REAL, d_p_above_spot REAL, wasserstein REAL,
        reasons TEXT, summary_text TEXT, embedding BLOB, xsearch_status TEXT)""",
    """CREATE TABLE IF NOT EXISTS XSEARCH_RUNS (
        run_id TEXT PRIMARY KEY, asset TEXT, window_start TEXT, window_end TEXT, search_from TEXT, search_to TEXT,
        query_mode TEXT, handles TEXT, model TEXT, grok_summary TEXT, citations TEXT, raw_content TEXT, error TEXT,
        created_at TEXT)""",
    """CREATE TABLE IF NOT EXISTS POSTS (
        post_id TEXT PRIMARY KEY, url TEXT, author TEXT, posted_at TEXT, text TEXT, text_source TEXT,
        embedding BLOB, sentiment_json TEXT)""",
    """CREATE TABLE IF NOT EXISTS EVENT_POSTS (
        event_id TEXT, post_id TEXT, run_id TEXT, query_mode TEXT, in_window INTEGER)""",
    """CREATE TABLE IF NOT EXISTS TRADES (
        trade_id TEXT PRIMARY KEY, created_at TEXT, asset TEXT, side TEXT, usd_amount REAL, quote_json TEXT,
        order_id TEXT, status TEXT, dry_run INTEGER, rationale TEXT, snapshot_id TEXT, event_id TEXT,
        cited_post_ids TEXT, customer_id TEXT, evidence_json TEXT, updated_at TEXT, error TEXT, symbol TEXT,
        asset_class TEXT, view_json TEXT, view_outcome_json TEXT)""",
    "CREATE INDEX IF NOT EXISTS snapshots_asset ON SNAPSHOTS (asset, taken_at)",
    "CREATE INDEX IF NOT EXISTS events_asset ON SHIFT_EVENTS (asset, window_end)",
    "CREATE INDEX IF NOT EXISTS event_posts_event ON EVENT_POSTS (event_id)",
    "CREATE INDEX IF NOT EXISTS trades_customer ON TRADES (customer_id, created_at)",
]

JSON_COLS = {"spot_json", "curve_json", "stats_json", "dropped_json", "reasons", "handles", "citations", "quote_json",
             "cited_post_ids", "evidence_json", "view_json", "view_outcome_json", "sentiment_json", "trade_p",
             "latest_curve", "prev_curve", "now_curve", "prev_q", "now_q", "modes", "event_ids"}
TS_COLS = {"resolution_date", "taken_at", "window_start", "window_end", "search_from", "search_to", "created_at",
           "updated_at", "posted_at", "snapshot_taken_at", "latest_taken_at"}
BOOL_COLS = {"dry_run", "in_window"}

_local = threading.local()
_schema_lock = threading.Lock()
_schema_ready: set[str] = set()


def path() -> Path:
    return Path(config.IDT_SQLITE_PATH)


def ts(v: Any) -> str | None:
    """A timestamp as fixed-width UTC ISO text, so text comparison is time comparison."""
    if v is None:
        return None
    if isinstance(v, str):
        v = datetime.fromisoformat(v.replace("Z", "+00:00"))
    if v.tzinfo is None:
        v = v.replace(tzinfo=timezone.utc)
    return v.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f+00:00")


def now() -> str:
    return ts(datetime.now(timezone.utc))


def connect() -> sqlite3.Connection:
    p = str(path())
    conn = getattr(_local, "conn", None)
    if conn is None or getattr(_local, "path", None) != p:
        try:
            Path(p).parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(p, timeout=15, isolation_level=None, check_same_thread=False)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=15000")
        except (OSError, sqlite3.Error) as e:
            raise StoreUnavailable(f"SQLite store at {p} can't be opened: {e}") from e
        conn.row_factory = sqlite3.Row
        _local.conn, _local.path = conn, p
        with _schema_lock:
            if p not in _schema_ready:
                _ensure(conn)
                _schema_ready.add(p)
    return conn


def probe() -> None:
    connect()


def _ensure(conn: sqlite3.Connection) -> None:
    for stmt in DDL:
        conn.execute(stmt)


def ensure_schema() -> None:
    _ensure(connect())


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    conn = connect()
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


def _decode(k: str, v: Any) -> Any:
    if v is None:
        return None
    if k in JSON_COLS and isinstance(v, str):
        try:
            return json.loads(v)
        except ValueError:
            return v
    if k in TS_COLS and isinstance(v, str):
        return datetime.fromisoformat(v)
    if k in BOOL_COLS:
        return bool(v)
    return v


def query(sql: str, params: Any = ()) -> list[dict]:
    rows = connect().execute(sql, tuple(params or ())).fetchall()
    return [{k.lower(): _decode(k.lower(), r[k]) for k in r.keys()} for r in rows]


def _j(v: Any) -> str:
    return json.dumps(v)


def insert_snapshots(run_id: str, items: list[tuple[str, dict]], spot: dict | None, taken_at: datetime,
                     source: str = "live") -> None:
    if not items:
        return
    spot_json = _j({k: v for k, v in (spot or {}).items() if k != "quotes"})
    mid = spot["mid"] if spot else None
    with tx() as c:
        c.executemany(
            """INSERT INTO SNAPSHOTS (snapshot_id, run_id, asset, resolution_date, venue, taken_at, spot_price,
                   spot_json, curve_json, stats_json, coherence_score, dropped_json, rules, summary_text, source)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            [(sid, run_id, d["asset"], ts(d["resolution_at"]), d["venue"], ts(taken_at), mid, spot_json,
              _j(d["points"]), _j({k: d[k] for k in STAT_KEYS}), d["coherence_score"], _j(d["dropped"]), d["rules"],
              snapshot_text({**d, "spot_mid": mid}, taken_at), source) for sid, d in items],
        )
        c.executemany(
            """INSERT INTO CONTRACTS (snapshot_id, venue, market_id, strike, raw_bid, raw_ask, raw_mid, fitted_prob,
                   volume) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            [(sid, d["venue"], ",".join(p["market_ids"]), p["strike"], p["bid"], p["ask"], p["raw"], p["fitted"],
              p["volume"]) for sid, d in items for p in d["points"]],
        )


def latest_live_run(asset: str) -> dict | None:
    rows = query("""SELECT run_id, MAX(taken_at) AS taken_at FROM SNAPSHOTS
                    WHERE asset = ? AND COALESCE(source, 'live') = 'live'
                    GROUP BY run_id ORDER BY taken_at DESC LIMIT 1""", (asset,))
    return {"run_id": rows[0]["run_id"], "taken_at": rows[0]["taken_at"].isoformat()} if rows else None


SNAPSHOT_COLS = ("snapshot_id, run_id, asset, resolution_date, venue, taken_at, spot_price, spot_json, curve_json, "
                 "stats_json, coherence_score, dropped_json, rules, summary_text, source")


def load_snapshot(snapshot_id: str) -> dict | None:
    rows = query(f"SELECT {SNAPSHOT_COLS} FROM SNAPSHOTS WHERE snapshot_id = ?", (snapshot_id,))
    return _snapshot_payload(rows[0]) if rows else None


def latest_snapshots(asset: str) -> list[dict]:
    rows = query(
        f"""SELECT {SNAPSHOT_COLS} FROM (
                SELECT {SNAPSHOT_COLS}, ROW_NUMBER() OVER (PARTITION BY venue, resolution_date
                                                          ORDER BY taken_at DESC) AS rn
                FROM SNAPSHOTS WHERE asset = ? AND COALESCE(source, 'live') = 'live' AND resolution_date > ?)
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
            """INSERT INTO SHIFT_EVENTS (event_id, asset, resolution_date, venue, window_start, window_end,
                   prev_snapshot_id, snapshot_id, level, d_median, d_p_above_spot, wasserstein, reasons,
                   summary_text, xsearch_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (e["event_id"], e["asset"], ts(e["resolution_at"]), e["venue"], ts(e["window_start"]),
             ts(e["window_end"]), e["prev_snapshot_id"], e["snapshot_id"], e["level"], e["d_median"],
             e["d_p_above_spot"], e["wasserstein"], _j(e["reasons"]), e["summary_text"], e["xsearch_status"]),
        )


def set_xsearch_status(event_ids: list[str], status: str) -> None:
    if not event_ids:
        return
    with tx() as c:
        c.execute(f"UPDATE SHIFT_EVENTS SET xsearch_status = ? WHERE event_id IN ({','.join('?' * len(event_ids))})",
                  (status, *event_ids))


def insert_xsearch_run(run: dict) -> None:
    with tx() as c:
        c.execute(
            """INSERT INTO XSEARCH_RUNS (run_id, asset, window_start, window_end, search_from, search_to, query_mode,
                   handles, model, grok_summary, citations, raw_content, error, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (run["run_id"], run["asset"], ts(run["window_start"]), ts(run["window_end"]), ts(run["search_from"]),
             ts(run["search_to"]), run["query_mode"], _j(run.get("handles")), run["model"], run.get("grok_summary"),
             _j(run.get("citations", [])), run.get("raw_content"), run.get("error"), now()),
        )


def upsert_posts(posts: list[dict]) -> None:
    if not posts:
        return
    with tx() as c:
        c.executemany(
            """INSERT OR IGNORE INTO POSTS (post_id, url, author, posted_at, text, text_source)
               VALUES (?, ?, ?, ?, ?, ?)""",
            [(p["post_id"], p["url"], p.get("author"), ts(p["posted_at"]), p.get("text"), p["text_source"])
             for p in posts],
        )


def link_event_posts(rows: list[tuple[str, str, str, str, bool]]) -> None:
    if not rows:
        return
    with tx() as c:
        c.executemany("INSERT INTO EVENT_POSTS (event_id, post_id, run_id, query_mode, in_window) VALUES (?, ?, ?, ?, ?)",
                      [(e, p, r, m, int(bool(w))) for e, p, r, m, w in rows])


def delete_backfill() -> None:
    backfill = "SELECT snapshot_id FROM SNAPSHOTS WHERE source = 'backfill'"
    with tx() as c:
        c.execute(f"DELETE FROM EVENT_POSTS WHERE event_id IN (SELECT event_id FROM SHIFT_EVENTS WHERE snapshot_id IN ({backfill}))")
        c.execute(f"DELETE FROM SHIFT_EVENTS WHERE snapshot_id IN ({backfill})")
        c.execute(f"DELETE FROM CONTRACTS WHERE snapshot_id IN ({backfill})")
        c.execute("DELETE FROM SNAPSHOTS WHERE source = 'backfill'")


def count_backfill() -> int:
    return int(query("SELECT COUNT(*) AS n FROM SNAPSHOTS WHERE source = 'backfill'")[0]["n"])


def event_post_sentiment(event_ids: list[str]) -> list[dict]:
    if not event_ids:
        return []
    return query(
        f"""SELECT ep.event_id, ep.query_mode, ep.in_window, p.post_id, p.sentiment_json
            FROM EVENT_POSTS ep JOIN POSTS p ON p.post_id = ep.post_id
            WHERE ep.event_id IN ({','.join('?' * len(event_ids))}) AND p.text IS NOT NULL""",
        tuple(event_ids),
    )


def embed_pending() -> None:
    """No Cortex here: rows stay unembedded and unscored (search ranks without similarity)."""


def insert_trade(t: dict) -> None:
    n = now()
    with tx() as c:
        c.execute(
            """INSERT INTO TRADES (trade_id, created_at, updated_at, customer_id, asset, side, usd_amount, quote_json,
                   order_id, status, dry_run, rationale, snapshot_id, event_id, cited_post_ids, evidence_json,
                   symbol, asset_class, view_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (t["trade_id"], n, n, t["customer_id"], t["asset"], t["side"], t["usd_amount"], _j(t.get("quote")),
             t.get("order_id"), t["status"], int(bool(t["dry_run"])), t.get("rationale"), t.get("snapshot_id"),
             t.get("event_id"), _j(t.get("cited_post_ids", [])), _j(t.get("evidence")), t.get("symbol"),
             t.get("asset_class"), _j(t.get("view"))),
        )


def update_trade(trade_id: str, status: str, order_id: str | None = None, error: str | None = None) -> None:
    with tx() as c:
        c.execute("""UPDATE TRADES SET status = ?, order_id = COALESCE(?, order_id), error = COALESCE(?, error),
                         updated_at = ? WHERE trade_id = ?""", (status, order_id, error, now(), trade_id))


def set_view_outcome(trade_id: str, outcome: dict) -> None:
    with tx() as c:
        c.execute("UPDATE TRADES SET view_outcome_json = ? WHERE trade_id = ?", (_j(outcome), trade_id))


def live_trades_total_usd() -> float:
    rows = query(f"SELECT COALESCE(SUM(usd_amount), 0) AS total FROM TRADES "
                 f"WHERE dry_run = 0 AND status NOT IN ({','.join('?' * len(LIVE_TRADE_STATUSES_EXCLUDED))})",
                 LIVE_TRADE_STATUSES_EXCLUDED)
    return float(rows[0]["total"])


def snapshot_meta(snapshot_id: str) -> dict | None:
    rows = query("SELECT snapshot_id, asset, run_id, COALESCE(source, 'live') AS source FROM SNAPSHOTS "
                 "WHERE snapshot_id = ?", (snapshot_id,))
    return rows[0] if rows else None


def journal(customer_id: str, limit: int = 100) -> list[dict]:
    return query(
        """WITH latest AS (
               SELECT asset, venue, resolution_date, snapshot_id, taken_at, curve_json FROM (
                   SELECT asset, venue, resolution_date, snapshot_id, taken_at, curve_json,
                          ROW_NUMBER() OVER (PARTITION BY asset, venue, resolution_date ORDER BY taken_at DESC) AS rn
                   FROM SNAPSHOTS WHERE COALESCE(source, 'live') = 'live')
               WHERE rn = 1)
           SELECT t.trade_id, t.created_at, t.updated_at, t.asset, t.side, t.usd_amount, t.quote_json, t.order_id,
                  t.status, t.dry_run, t.rationale, t.snapshot_id, t.event_id, t.cited_post_ids, t.evidence_json, t.error,
                  t.symbol, t.asset_class, t.view_json, t.view_outcome_json,
                  s.venue, s.resolution_date, s.taken_at AS snapshot_taken_at,
                  json_extract(s.stats_json, '$.p_above_spot') AS trade_p,
                  l.snapshot_id AS latest_snapshot_id, l.taken_at AS latest_taken_at, l.curve_json AS latest_curve
           FROM TRADES t
           LEFT JOIN SNAPSHOTS s ON s.snapshot_id = t.snapshot_id
           LEFT JOIN latest l ON l.asset = s.asset AND l.venue = s.venue AND l.resolution_date = s.resolution_date
                AND l.taken_at > s.taken_at
           WHERE t.customer_id = ?
           ORDER BY t.created_at DESC LIMIT ?""",
        (customer_id, limit),
    )


def shift_event_exists(event_id: str, asset: str) -> bool:
    return bool(query("SELECT 1 FROM SHIFT_EVENTS WHERE event_id = ? AND asset = ?", (event_id, asset)))


def latest_event(asset: str) -> dict | None:
    since = ts(datetime.now(timezone.utc) - timedelta(hours=24))
    rows = query(
        """SELECT e.event_id, e.venue, e.resolution_date, e.window_start, e.window_end, e.level, e.reasons,
                  e.xsearch_status, s0.curve_json AS prev_curve, s1.curve_json AS now_curve, s1.source
           FROM SHIFT_EVENTS e
           JOIN SNAPSHOTS s0 ON s0.snapshot_id = e.prev_snapshot_id
           JOIN SNAPSHOTS s1 ON s1.snapshot_id = e.snapshot_id
           WHERE e.asset = ? AND e.window_end > ?
           ORDER BY (e.xsearch_status = 'done') DESC, e.window_end DESC LIMIT 1""",
        (asset, since),
    )
    return rows[0] if rows else None


def event_top_posts(event_id: str, limit: int = 4) -> list[dict]:
    return query(
        """SELECT DISTINCT p.post_id, p.url, p.author, p.posted_at, p.text, ep.in_window, p.sentiment_json
           FROM EVENT_POSTS ep JOIN POSTS p ON p.post_id = ep.post_id
           WHERE ep.event_id = ? AND p.text IS NOT NULL
           ORDER BY ep.in_window DESC, p.posted_at DESC LIMIT ?""",
        (event_id, int(limit)),
    )


def list_shift_rows(asset: str, since: datetime) -> list[dict]:
    return query(
        """SELECT e.event_id, e.asset, e.venue, e.resolution_date, e.window_start, e.window_end, e.level,
                  e.d_median, e.d_p_above_spot, e.wasserstein, e.reasons, e.xsearch_status, s1.source,
                  json_extract(s0.stats_json, '$.quantiles') AS prev_q, json_extract(s1.stats_json, '$.quantiles') AS now_q,
                  s0.curve_json AS prev_curve, s1.curve_json AS now_curve,
                  (SELECT COUNT(DISTINCT post_id) FROM EVENT_POSTS ep WHERE ep.event_id = e.event_id) AS n_posts
           FROM SHIFT_EVENTS e
           JOIN SNAPSHOTS s0 ON s0.snapshot_id = e.prev_snapshot_id
           JOIN SNAPSHOTS s1 ON s1.snapshot_id = e.snapshot_id
           WHERE e.asset = ? AND e.window_end >= ?
           ORDER BY e.window_end DESC""",
        (asset, ts(since)),
    )


def shift_event(event_id: str) -> dict | None:
    rows = query("""SELECT event_id, asset, resolution_date, venue, window_start, window_end, prev_snapshot_id,
                           snapshot_id, level, d_median, d_p_above_spot, wasserstein, reasons, summary_text,
                           xsearch_status
                    FROM SHIFT_EVENTS WHERE event_id = ?""", (event_id,))
    return rows[0] if rows else None


def event_links(event_id: str) -> list[dict]:
    return query(
        """SELECT ep.query_mode, ep.in_window, ep.run_id, p.post_id, p.url, p.author, p.posted_at, p.text, p.text_source,
                  p.sentiment_json
           FROM EVENT_POSTS ep JOIN POSTS p ON p.post_id = ep.post_id
           WHERE ep.event_id = ? ORDER BY p.posted_at""",
        (event_id,),
    )


def xsearch_runs(run_ids: list[str]) -> list[dict]:
    if not run_ids:
        return []
    return query(
        f"""SELECT run_id, query_mode, model, grok_summary, search_from, search_to, handles, error,
                   json_array_length(citations) AS n_citations
            FROM XSEARCH_RUNS WHERE run_id IN ({','.join('?' * len(run_ids))})""",
        tuple(run_ids),
    )


def search_events(text: str, assets: list[str], start: datetime, end: datetime, venue: str | None,
                  limit: int) -> list[dict]:
    """Shift events in the window, biggest probability move first (no embeddings, so sim is None)."""
    venue_sql = "AND e.venue = ?" if venue else ""
    return query(
        f"""SELECT e.event_id, e.asset, e.venue, e.resolution_date, e.window_start, e.window_end, e.level,
                   e.d_median, e.d_p_above_spot, e.wasserstein, e.reasons, e.prev_snapshot_id, e.snapshot_id,
                   e.xsearch_status, s1.source,
                   json_extract(s0.stats_json, '$.quantiles') AS prev_q, json_extract(s1.stats_json, '$.quantiles') AS now_q,
                   s0.curve_json AS prev_curve, s1.curve_json AS now_curve, NULL AS sim
            FROM SHIFT_EVENTS e
            JOIN SNAPSHOTS s0 ON s0.snapshot_id = e.prev_snapshot_id
            JOIN SNAPSHOTS s1 ON s1.snapshot_id = e.snapshot_id
            WHERE e.asset IN ({','.join('?' * len(assets))}) AND e.window_end BETWEEN ? AND ? {venue_sql}
            ORDER BY ABS(e.d_p_above_spot) DESC
            LIMIT ?""",
        (*assets, ts(start), ts(end), *([venue] if venue else []), int(limit)),
    )


def search_posts(text: str, assets: list[str], start: datetime, end: datetime, event_ids: list[str],
                 posted_from: datetime, limit: int) -> list[dict]:
    """Posts linked to the window's shifts, in-window and newest first (no embeddings, so sim is None)."""
    scope = (f"ep.event_id IN ({','.join('?' * len(event_ids))})" if event_ids
             else f"e.asset IN ({','.join('?' * len(assets))}) AND e.window_end BETWEEN ? AND ?")
    scope_params = tuple(event_ids) if event_ids else (*assets, ts(start), ts(end))
    return query(
        f"""WITH linked AS (
                SELECT ep.post_id, json_group_array(DISTINCT ep.query_mode) AS modes, MAX(ep.in_window) AS in_window,
                       json_group_array(DISTINCT ep.event_id) AS event_ids
                FROM EVENT_POSTS ep JOIN SHIFT_EVENTS e ON e.event_id = ep.event_id
                WHERE {scope}
                GROUP BY ep.post_id)
            SELECT p.post_id, p.url, p.author, p.posted_at, p.text, p.text_source, l.modes, l.in_window, l.event_ids,
                   p.sentiment_json, NULL AS sim
            FROM POSTS p JOIN linked l ON l.post_id = p.post_id
            WHERE p.text IS NOT NULL AND p.posted_at BETWEEN ? AND ?
            ORDER BY l.in_window DESC, p.posted_at DESC
            LIMIT ?""",
        (*scope_params, ts(posted_from), ts(end), int(limit)),
    )


def complete(prompt: str) -> str:
    raise CortexUnavailable("Snowflake Cortex (AI_COMPLETE) is unavailable while the store runs on SQLite")
