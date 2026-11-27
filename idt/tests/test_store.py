from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from idt import api, config, evidence
from idt.rag import answer
from idt.store import active, snowflake, sqlite
from idt.store.common import CortexUnavailable, StoreUnavailable

NOW = datetime.now(timezone.utc).replace(microsecond=0)
RES = NOW + timedelta(days=2)


def dist(median: float, venue: str = "polymarket") -> dict:
    pts = [{"strike": k, "fitted": f, "raw": f, "bid": f - 0.01, "ask": f + 0.01, "volume": 10.0,
            "market_ids": [f"m{k}"]} for k, f in ((90_000, 0.9), (100_000, 0.5), (110_000, 0.1))]
    return {"asset": "BTC", "venue": venue, "resolution_at": RES.isoformat(), "points": pts,
            "quantiles": [{"q": 0.1, "value": 91_000, "bound": None}, {"q": 0.5, "value": median, "bound": None},
                          {"q": 0.9, "value": 109_000, "bound": None}],
            "buckets": [], "mean": median, "mean_assumption": "x", "iqr": 9_000.0, "iqr_over_median": 0.09,
            "p_above_spot": {"level": 100_000.0, "prob": 0.5}, "overround": 0.0, "coherence_score": 0.001,
            "dropped": [], "rules": "rules"}


SPOT = {"asset": "BTC", "mid": 100_000.0, "quotes": [1, 2]}


def seed():
    s0, s1 = sqlite.new_id(), sqlite.new_id()
    sqlite.insert_snapshots("run0", [(s0, dist(100_000))], SPOT, NOW - timedelta(minutes=10))
    sqlite.insert_snapshots("run1", [(s1, dist(101_000))], SPOT, NOW - timedelta(minutes=5))
    ev = {"event_id": "ev1", "asset": "BTC", "resolution_at": RES.isoformat(), "venue": "polymarket",
          "window_start": (NOW - timedelta(minutes=10)).isoformat(), "window_end": (NOW - timedelta(minutes=5)).isoformat(),
          "prev_snapshot_id": s0, "snapshot_id": s1, "level": 100_000.0, "d_median": 1000.0, "d_p_above_spot": 0.04,
          "wasserstein": 500.0, "reasons": ["median moved"], "summary_text": "BTC moved", "xsearch_status": "done"}
    sqlite.insert_shift_event(ev)
    sqlite.upsert_posts([{"post_id": "p1", "url": "https://x.com/p1", "author": "a", "posted_at": NOW - timedelta(minutes=7),
                          "text": "[ETF] inflows", "text_source": "grok"}])
    sqlite.upsert_posts([{"post_id": "p1", "url": "dup", "posted_at": NOW, "text": "dup", "text_source": "grok"}])
    sqlite.link_event_posts([("ev1", "p1", "xr1", "open", True)])
    sqlite.insert_xsearch_run({"run_id": "xr1", "asset": "BTC", "window_start": ev["window_start"],
                               "window_end": ev["window_end"], "search_from": ev["window_start"],
                               "search_to": ev["window_end"], "query_mode": "open", "handles": None, "model": "grok",
                               "citations": ["a", "b"]})
    return s0, s1


def test_sqlite_round_trip():
    s0, s1 = seed()
    assert sqlite.latest_live_run("BTC")["run_id"] == "run1"
    snap = sqlite.load_snapshot(s0)
    assert snap["points"][1]["strike"] == 100_000 and snap["quantiles"][1]["value"] == 100_000
    assert datetime.fromisoformat(snap["resolution_at"]) == RES
    latest = sqlite.latest_snapshots("BTC")
    assert [s["snapshot_id"] for s in latest] == [s1]
    assert sqlite.snapshot_meta(s1) == {"snapshot_id": s1, "asset": "BTC", "run_id": "run1", "source": "live"}

    e = sqlite.latest_event("BTC")
    assert e["event_id"] == "ev1" and e["reasons"] == ["median moved"] and e["prev_curve"][0]["fitted"] == 0.9
    assert sqlite.shift_event_exists("ev1", "BTC") and not sqlite.shift_event_exists("ev1", "ETH")
    posts = sqlite.event_top_posts("ev1")
    assert posts[0]["text"] == "[ETF] inflows" and posts[0]["in_window"] is True  # text isn't JSON-decoded
    rows = sqlite.list_shift_rows("BTC", NOW - timedelta(hours=1))
    assert rows[0]["now_q"][1]["value"] == 101_000 and rows[0]["n_posts"] == 1
    assert sqlite.shift_event("ev1")["summary_text"] == "BTC moved"
    assert sqlite.event_links("ev1")[0]["post_id"] == "p1"
    assert sqlite.xsearch_runs(["xr1"])[0]["n_citations"] == 2
    assert sqlite.event_post_sentiment(["ev1"])[0]["sentiment_json"] is None

    found = sqlite.search_events("why", ["BTC"], NOW - timedelta(hours=1), NOW, None, 6)
    assert found[0]["event_id"] == "ev1" and found[0]["sim"] is None
    p = sqlite.search_posts("why", ["BTC"], NOW - timedelta(hours=1), NOW, ["ev1"], NOW - timedelta(hours=2), 8)
    assert p[0]["modes"] == ["open"] and p[0]["event_ids"] == ["ev1"] and p[0]["in_window"] is True
    sqlite.embed_pending()
    with pytest.raises(CortexUnavailable):
        sqlite.complete("hi")

    sqlite.set_xsearch_status(["ev1"], "error")
    assert sqlite.shift_event("ev1")["xsearch_status"] == "error"
    sqlite.delete_backfill()
    assert sqlite.count_backfill() == 0 and sqlite.load_snapshot(s0)


def trade(**kw):
    return {"trade_id": "t" * 16, "customer_id": "c1", "asset": "AAPL", "symbol": "AAPLX", "asset_class": "stock",
            "side": "buy", "usd_amount": 5.0, "status": "pending", "dry_run": False, "quote": {"qty": "5"},
            "view": {"strike": 360}, "evidence": None, **kw}


def test_sqlite_trades_journal_and_total():
    s0, s1 = seed()
    sqlite.insert_trade(trade())
    sqlite.insert_trade(trade(trade_id="b" * 16, asset="BTC", symbol="CBBTC", asset_class="crypto", snapshot_id=s0,
                              usd_amount=3.0, dry_run=True, view=None, evidence={"version": "run0"}))
    sqlite.update_trade("t" * 16, "complete", order_id="o1")
    sqlite.set_view_outcome("t" * 16, {"status": "won"})
    assert sqlite.live_trades_total_usd() == 5.0
    rows = {r["trade_id"]: r for r in sqlite.journal("c1")}
    stock, btc = rows["t" * 16], rows["b" * 16]
    assert stock["status"] == "complete" and stock["order_id"] == "o1" and stock["dry_run"] is False
    assert stock["view_outcome_json"] == {"status": "won"} and stock["resolution_date"] is None
    assert btc["trade_p"] == {"level": 100_000.0, "prob": 0.5} and btc["latest_snapshot_id"] == s1
    assert isinstance(btc["created_at"], datetime) and btc["evidence_json"] == {"version": "run0"}
    assert sqlite.journal("someone-else") == []


def test_auto_falls_back_to_sqlite_and_caches_the_failure(monkeypatch):
    calls = []

    def probe():
        calls.append(1)
        raise StoreUnavailable("390913: Your free trial has ended")
    monkeypatch.setattr(config, "IDT_STORE", "auto")
    monkeypatch.setattr(snowflake, "configured", lambda: True)
    monkeypatch.setattr(snowflake, "probe", probe)
    assert active.name() == "sqlite"
    assert active.journal("c1") == [] and active.name() == "sqlite"
    assert len(calls) == 1  # tried once, then cached
    assert "trial" in active.status()["snowflake_down_reason"]

    monkeypatch.setattr(config, "STORE_RETRY_SECONDS", 0)
    active.mark_down("again")
    active.name()
    assert len(calls) == 2  # retried once the cache expired


def test_auto_uses_snowflake_when_it_answers_and_falls_back_mid_call(monkeypatch):
    monkeypatch.setattr(config, "IDT_STORE", "auto")
    monkeypatch.setattr(snowflake, "configured", lambda: True)
    monkeypatch.setattr(snowflake, "probe", lambda: None)
    assert active.name() == "snowflake"

    def lost(*a):
        raise StoreUnavailable("connection lost")
    monkeypatch.setattr(snowflake, "journal", lost)
    assert active.journal("c1") == []  # served by SQLite
    assert active.name() == "sqlite"


def test_unconfigured_snowflake_never_probes(monkeypatch):
    monkeypatch.setattr(config, "IDT_STORE", "auto")
    monkeypatch.setattr(snowflake, "configured", lambda: False)
    monkeypatch.setattr(snowflake, "probe", lambda: pytest.fail("probed"))
    assert active.name() == "sqlite"


def test_pinned_snowflake_down_is_a_503_not_a_500(monkeypatch):
    def down(*a):
        raise StoreUnavailable("Snowflake login failed: 390913")
    monkeypatch.setattr(config, "IDT_STORE", "snowflake")
    monkeypatch.setattr(snowflake, "journal", down)
    res = TestClient(api.app).get("/internal/journal?customer_id=c1")
    assert res.status_code == 503 and res.json()["code"] == "store_unavailable"


def test_live_total_counts_sqlite_trades_alongside_snowflake(monkeypatch):
    sqlite.insert_trade(trade())
    monkeypatch.setattr(config, "IDT_STORE", "auto")
    monkeypatch.setattr(snowflake, "configured", lambda: True)
    monkeypatch.setattr(snowflake, "probe", lambda: None)
    monkeypatch.setattr(snowflake, "live_trades_total_usd", lambda: 7.0)
    assert active.live_trades_total_usd() == 12.0


def test_journal_and_evidence_endpoints_work_through_sqlite(monkeypatch):
    s0, s1 = seed()
    monkeypatch.setattr(evidence, "refresh_in_background", lambda a: False)  # no live venue calls in tests
    c = TestClient(api.app)
    stock = {"trade_id": "s" * 16, "customer_id": "c9", "asset": "AAPL", "symbol": "AAPLX", "asset_class": "stock",
             "side": "buy", "usd_amount": 5, "status": "dry_run", "dry_run": True}
    assert c.post("/internal/trades", json=stock).status_code == 200
    btc = {**stock, "trade_id": "b" * 16, "asset": "BTC", "symbol": "CBBTC", "asset_class": "crypto",
           "snapshot_id": s1, "version": "run1", "event_id": "ev1"}
    assert c.post("/internal/trades", json=btc).status_code == 200
    assert c.patch(f"/internal/trades/{'s' * 16}", json={"status": "complete"}).status_code == 200

    res = c.get("/internal/journal?customer_id=c9")
    assert res.status_code == 200 and res.headers["X-IDT-Store"] == "sqlite"
    rows = {r["trade_id"]: r for r in res.json()}
    assert rows["s" * 16]["status"] == "complete" and rows["s" * 16]["thesis"] is None
    assert rows["b" * 16]["venue"] == "polymarket" and rows["b" * 16]["thesis"]["p_at_trade"] == 0.5
    assert rows["b" * 16]["evidence"]["version"] == "run1"

    ev = c.get("/api/idt/evidence?asset=BTC")
    assert ev.status_code == 200 and ev.json()["store"] == "sqlite" and ev.json()["version"] == "run1"
    assert ev.json()["event"]["event_id"] == "ev1" and ev.json()["event"]["posts"][0]["post_id"] == "p1"
    assert c.get("/api/idt/shifts?asset=BTC").json()[0]["event_id"] == "ev1"
    assert c.get("/api/idt/shifts/ev1").json()["posts"]["open"][0]["post_id"] == "p1"
    assert c.get("/internal/trades/total").json() == {"total_usd": 0.0, "store": "sqlite"}


def test_evidence_on_an_empty_store_is_well_formed(monkeypatch):
    monkeypatch.setattr(evidence, "refresh_in_background", lambda a: True)
    body = TestClient(api.app).get("/api/idt/evidence?asset=ETH").json()
    assert body["version"] is None and body["ladders"] == [] and body["event"] is None and body["refreshing"]


def test_ask_degrades_without_cortex(monkeypatch):
    e = {"event_id": "ev1", "asset": "BTC", "venue": "polymarket", "resolution_at": RES.isoformat(),
         "window_start": NOW.isoformat(), "window_end": NOW.isoformat(), "source": "live", "median_before": 1.0,
         "median_after": 2.0, "level": 1.0, "p_before": 0.4, "p_after": 0.5}
    monkeypatch.setattr(answer.retrieve, "events", lambda q: [e])
    monkeypatch.setattr(answer.retrieve, "posts", lambda q, ids: [])
    out = answer.ask("why did BTC move today?")
    assert out["degraded"] and out["store"] == "sqlite" and out["numbers"] == [e] and not out["refused"]
