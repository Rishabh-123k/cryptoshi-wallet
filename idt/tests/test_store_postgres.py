"""The Postgres engine store: schema parity with the migration, SQL shape, and the auto selector.

No Postgres runs in CI here, so most tests drive postgres.py through a fake connection that records SQL. Set
TEST_DATABASE_URL to a throwaway database to also run the full round trip against a real server (it works in a
fresh schema that is dropped afterwards).
"""
import os
import re
import uuid
from contextlib import contextmanager
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from idt import api, config
from idt.store import active, postgres, snowflake, sqlite
from idt.store.common import CortexUnavailable, StoreUnavailable
from tests.test_store import NOW, RES, SPOT, dist, trade

MIGRATION = (Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "0001_init.sql").read_text()


def norm(sql: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"--[^\n]*", "", sql)).strip()


def create_table(sql: str, table: str) -> str:
    m = re.search(rf"CREATE TABLE IF NOT EXISTS {table} \((.*?)\n\)", sql, re.S)
    assert m, f"{table} missing"
    return norm(m.group(1))


@pytest.mark.parametrize("table", postgres.TABLES)
def test_engine_ddl_matches_the_supabase_migration(table):
    ddl = "\n".join(postgres.DDL)
    assert create_table(ddl, table) == create_table(MIGRATION, table)
    assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in MIGRATION
    assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in postgres.DDL


def test_migration_indexes_cover_the_engine_indexes():
    for stmt in postgres.DDL:
        if stmt.startswith("CREATE INDEX"):
            assert stmt in MIGRATION
    assert "CREATE POLICY" not in MIGRATION.upper()


class FakeCursor:
    def __init__(self, log):
        self.log, self.description = log, None

    def execute(self, sql, params=()):
        self.log.append((sql, tuple(params)))

    def executemany(self, sql, seq):
        for params in seq:
            self.log.append((sql, tuple(params)))

    def fetchall(self):
        return []

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeConn:
    closed = broken = False

    def __init__(self):
        self.log = []

    def cursor(self):
        return FakeCursor(self.log)

    @contextmanager
    def transaction(self):
        yield

    def execute(self, sql, params=()):
        self.log.append((sql, tuple(params)))


@pytest.fixture
def fake(monkeypatch):
    conn = FakeConn()
    monkeypatch.setattr(postgres, "connect", lambda: conn)
    return conn


def test_every_statement_binds_exactly_its_placeholders(fake):
    s0 = "s0"
    postgres.insert_snapshots("run0", [(s0, dist(100_000))], SPOT, NOW)
    postgres.insert_shift_event({"event_id": "ev1", "asset": "BTC", "resolution_at": RES.isoformat(), "venue": "polymarket",
                                 "window_start": NOW.isoformat(), "window_end": NOW.isoformat(), "prev_snapshot_id": s0,
                                 "snapshot_id": s0, "level": 1.0, "d_median": 1.0, "d_p_above_spot": 0.1,
                                 "wasserstein": 1.0, "reasons": ["x"], "summary_text": "s", "xsearch_status": "done"})
    postgres.set_xsearch_status(["ev1"], "error")
    postgres.insert_xsearch_run({"run_id": "xr1", "asset": "BTC", "window_start": NOW, "window_end": NOW,
                                 "search_from": NOW, "search_to": NOW, "query_mode": "open", "model": "grok"})
    postgres.upsert_posts([{"post_id": "p1", "url": "u", "posted_at": NOW, "text": "t", "text_source": "grok"}])
    postgres.link_event_posts([("ev1", "p1", "xr1", "open", 1)])
    postgres.delete_backfill()
    postgres.insert_trade(trade())
    postgres.update_trade("t" * 16, "complete", order_id="o1")
    postgres.set_view_outcome("t" * 16, {"status": "won"})
    for call in (lambda: postgres.latest_live_run("BTC"), lambda: postgres.load_snapshot(s0),
                 lambda: postgres.latest_snapshots("BTC"), lambda: postgres.event_post_sentiment(["ev1"]),
                 lambda: postgres.snapshot_meta(s0), lambda: postgres.journal("c1"),
                 lambda: postgres.shift_event_exists("ev1", "BTC"), lambda: postgres.latest_event("BTC"),
                 lambda: postgres.event_top_posts("ev1"), lambda: postgres.list_shift_rows("BTC", NOW),
                 lambda: postgres.shift_event("ev1"), lambda: postgres.event_links("ev1"),
                 lambda: postgres.xsearch_runs(["xr1"]),
                 lambda: postgres.search_events("q", ["BTC"], NOW, NOW, "polymarket", 6),
                 lambda: postgres.search_events("q", ["BTC"], NOW, NOW, None, 6),
                 lambda: postgres.search_posts("q", ["BTC"], NOW, NOW, ["ev1"], NOW, 8),
                 lambda: postgres.search_posts("q", ["BTC"], NOW, NOW, [], NOW, 8)):
        call()
    assert len(fake.log) > 25
    for sql, params in fake.log:
        assert sql.count("%s") == len(params), sql
        assert "?" not in sql and "json_extract" not in sql and "json_group_array" not in sql, sql
        assert "INSERT OR IGNORE" not in sql
        assert all(not isinstance(p, str) or not p.startswith("20") for p in params), "timestamps go as datetimes"
    trade_sql, trade_params = next((s, p) for s, p in fake.log if s.lstrip().startswith("INSERT INTO trades"))
    assert trade_params[10] is False  # dry_run is a real boolean


def test_no_cortex_on_postgres():
    postgres.embed_pending()
    with pytest.raises(CortexUnavailable):
        postgres.complete("hi")


def test_unconfigured_postgres_is_unavailable(monkeypatch):
    monkeypatch.setattr(config, "DATABASE_URL", "")
    assert not postgres.configured()
    with pytest.raises(StoreUnavailable):
        postgres._connect_new()


def _auto(monkeypatch, pg_probe, sf_probe=None):
    monkeypatch.setattr(config, "IDT_STORE", "auto")
    monkeypatch.setattr(postgres, "configured", lambda: True)
    monkeypatch.setattr(postgres, "probe", pg_probe)
    monkeypatch.setattr(snowflake, "configured", lambda: sf_probe is not None)
    monkeypatch.setattr(snowflake, "probe", sf_probe or (lambda: pytest.fail("probed snowflake")))


def test_auto_prefers_postgres(monkeypatch):
    _auto(monkeypatch, lambda: None, lambda: pytest.fail("probed snowflake"))
    assert active.name() == "postgres"
    assert active.status() == {"mode": "auto", "store": "postgres", "postgres_down_reason": None,
                               "snowflake_down_reason": None}


def test_auto_falls_from_postgres_to_snowflake_to_sqlite_and_caches(monkeypatch):
    calls = []

    def pg_down():
        calls.append("pg")
        raise StoreUnavailable("Postgres connection failed: timeout")

    _auto(monkeypatch, pg_down, lambda: None)
    assert active.name() == "snowflake" and active.name() == "snowflake"
    assert calls == ["pg"]  # cached
    assert "timeout" in active.status()["postgres_down_reason"]

    def sf_down():
        raise StoreUnavailable("390913")
    monkeypatch.setattr(snowflake, "probe", sf_down)
    active.mark_down("x", "snowflake")
    assert active.name() == "sqlite"


def test_auto_falls_back_mid_call_and_the_total_counts_sqlite(monkeypatch):
    sqlite.insert_trade(trade())
    _auto(monkeypatch, lambda: None)
    monkeypatch.setattr(postgres, "live_trades_total_usd", lambda: 7.0)
    assert active.live_trades_total_usd() == 12.0

    def lost(*a):
        raise StoreUnavailable("connection lost")
    monkeypatch.setattr(postgres, "journal", lost)
    assert [r["trade_id"] for r in active.journal("c1")] == ["t" * 16]  # served by SQLite
    assert active.name() == "sqlite"
    assert active.live_trades_total_usd() == 5.0


def test_pinned_postgres_down_is_a_503(monkeypatch):
    def down(*a):
        raise StoreUnavailable("Postgres connection failed")
    monkeypatch.setattr(config, "IDT_STORE", "postgres")
    monkeypatch.setattr(postgres, "journal", down)
    res = TestClient(api.app).get("/internal/journal?customer_id=c1")
    assert res.status_code == 503 and res.json()["code"] == "store_unavailable"


def test_unconfigured_postgres_never_probes(monkeypatch):
    monkeypatch.setattr(config, "IDT_STORE", "auto")
    monkeypatch.setattr(postgres, "probe", lambda: pytest.fail("probed"))
    monkeypatch.setattr(snowflake, "configured", lambda: False)
    assert active.name() == "sqlite"


TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL")


@pytest.fixture
def real_pg(monkeypatch):
    schema = f"idt_test_{uuid.uuid4().hex[:8]}"
    monkeypatch.setattr(config, "DATABASE_URL", TEST_DATABASE_URL)
    original = postgres._connect_new

    def in_schema():
        conn = original()
        conn.execute(f"CREATE SCHEMA IF NOT EXISTS {schema}")
        conn.execute(f"SET search_path TO {schema}")
        return conn
    monkeypatch.setattr(postgres, "_connect_new", in_schema)
    postgres._drop()
    postgres._schema_ready.clear()
    yield
    postgres.query(f"DROP SCHEMA {schema} CASCADE")
    postgres._drop()
    postgres._schema_ready.clear()


@pytest.mark.skipif(not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway Postgres")
def test_round_trip_on_a_real_postgres(real_pg, monkeypatch):
    import tests.test_store as ts
    monkeypatch.setattr(ts, "sqlite", postgres)  # the SQLite round trip, run against Postgres
    ts.test_sqlite_round_trip()
    ts.test_sqlite_trades_journal_and_total()
    assert postgres.journal("c1")[0]["created_at"].tzinfo is not None
    assert postgres.latest_event("BTC")["window_end"] > NOW - timedelta(hours=1)
