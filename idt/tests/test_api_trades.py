from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from idt import api

VIEW = {"underlying": "aapl", "strike": 360, "side": "yes", "prob": 0.42, "resolves_at": "2026-11-27T21:00:00Z",
        "source": "model"}
TRADE = {"trade_id": "t" * 16, "customer_id": "c1", "asset": "AAPL", "symbol": "AAPLX", "asset_class": "stock",
         "view": VIEW, "side": "buy", "usd_amount": 5, "status": "dry_run", "dry_run": True,
         "version": None, "snapshot_id": None}


@pytest.fixture
def stored(monkeypatch):
    rows = []
    monkeypatch.setattr(api.store, "insert_trade", rows.append)
    return rows


def test_records_a_stock_view_trade_without_snapshot_evidence(stored):
    res = TestClient(api.app).post("/internal/trades", json=TRADE)
    assert res.status_code == 200
    row = stored[0]
    assert row["asset"] == "AAPL" and row["evidence"] is None and row["symbol"] == "AAPLX"
    assert row["view"] == {**VIEW, "underlying": "AAPL", "strike": 360.0, "resolves_at": "2026-11-27T21:00:00+00:00"}


def test_plain_btc_trade_without_evidence_is_journaled(stored):
    res = TestClient(api.app).post("/internal/trades", json={**TRADE, "asset": "BTC", "symbol": "CBBTC",
                                                            "asset_class": "crypto", "view": None})
    assert res.status_code == 200
    assert stored[0]["asset"] == "BTC" and stored[0]["snapshot_id"] is None and stored[0]["evidence"] is None


def test_btc_trade_with_a_mismatched_snapshot_is_refused(stored, monkeypatch):
    monkeypatch.setattr(api.store, "snapshot_meta", lambda sid: None)
    res = TestClient(api.app).post("/internal/trades", json={**TRADE, "asset": "BTC", "view": None,
                                                            "snapshot_id": "s1", "version": "v1"})
    assert res.status_code == 409 and not stored


def test_stock_tickers_are_refused_by_crypto_only_endpoints():
    assert TestClient(api.app).get("/internal/evidence/version?asset=AAPL").status_code == 400
    assert TestClient(api.app).get("/api/idt/shifts?asset=$$$").status_code == 400


def test_journal_view_resolves_and_stores_a_final_outcome(monkeypatch):
    saved = []
    monkeypatch.setattr(api.store, "set_view_outcome", lambda tid, o: saved.append((tid, o)))
    row = {"trade_id": "t1", "symbol": "AAPLX", "view_json": {**VIEW, "underlying": "AAPL"}, "view_outcome_json": None}
    now = datetime(2026, 11, 28, tzinfo=timezone.utc)

    got = api.journal_view(row, now, price_at=lambda s, t: 370.0)

    assert got["outcome"]["status"] == "won" and got["strike"] == 360
    assert saved == [("t1", got["outcome"])]
    assert api.journal_view({**row, "view_json": None}, now) is None


def test_stock_ladder_endpoint_maps_errors(monkeypatch):
    def lookup(*a):
        raise LookupError("True Markets has no price for any listing of ZZZZ")
    monkeypatch.setattr(api.stocks, "ladder", lookup)
    assert TestClient(api.app).get("/api/idt/stocks/ladder?underlying=ZZZZ").status_code == 404
