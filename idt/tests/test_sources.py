import json
from datetime import datetime, timezone
from pathlib import Path

from idt.model.distribution import fit
from idt.model.ladder import build_ladder
from idt.sources import kalshi, polymarket

FX = Path(__file__).resolve().parent.parent / "fixtures"
NOW = datetime(2026, 10, 24, 16, 30, tzinfo=timezone.utc)


def load(name):
    return json.loads((FX / name).read_text())


def test_polymarket_oct30_ladder_parses_all_strikes():
    ev = load("polymarket_event_btc_oct30.json")
    contracts, rejected = polymarket.parse_event(ev, "BTC", NOW)
    assert not rejected
    assert sorted(c.strike for c in contracts) == [72_000 + 2_000 * i for i in range(11)]
    assert all(c.resolution_at == datetime(2026, 10, 30, 16, tzinfo=timezone.utc) for c in contracts)
    assert "Binance" in contracts[0].rules


def test_polymarket_rejects_wrong_asset_and_touch_markets():
    ev = load("polymarket_event_btc_oct30.json")
    assert polymarket.parse_event(ev, "ETH", NOW)[0] == []
    touch = {**ev, "title": "What price will Bitcoin hit on October 30?"}
    assert polymarket.parse_event(touch, "BTC", NOW)[1][0]["reason"] == "event title not a price ladder"


def test_polymarket_rejects_resolved_event_and_bad_question():
    ev = load("polymarket_event_btc_oct30.json")
    assert polymarket.parse_event(ev, "BTC", datetime(2026, 11, 1, tzinfo=timezone.utc))[0] == []
    bad = {**ev, "markets": [{**ev["markets"][0], "question": "Will the price of Bitcoin be above $80k soon?"}]}
    assert polymarket.parse_event(bad, "BTC", NOW)[1][0]["reason"] == "question did not match strict regex"


def test_polymarket_missing_book_side_maps_to_empty():
    ev = load("polymarket_event_btc_oct30.json")
    mk = {k: v for k, v in ev["markets"][0].items() if k != "bestBid"}
    c, _ = polymarket.parse_event({**ev, "markets": [mk]}, "BTC", NOW)
    assert c[0].bid == 0.0


def test_kalshi_above_series_groups_into_fittable_ladder():
    ms = load("kalshi_markets_KXBTCD.json")["markets"]
    contracts, _ = kalshi.parse_markets(ms, "BTC", False, NOW)
    oct30 = [c for c in contracts if c.resolution_at == datetime(2026, 10, 30, 21, tzinfo=timezone.utc)]
    assert len(oct30) == 50 and all(c.kind == "above" for c in oct30)
    lad = build_ladder(oct30, max_spread=0.10)
    d = fit([p.strike for p in lad.points], [p.prob for p in lad.points], [p.weight for p in lad.points])
    assert all(a >= b for a, b in zip(d.fitted, d.fitted[1:]))
    assert d.quantiles[2].value is not None


def test_kalshi_range_series_tails_become_open_buckets():
    ms = load("kalshi_markets_KXBTC.json")["markets"]
    contracts, rejected = kalshi.parse_markets(ms, "BTC", True, NOW)
    assert not [r for r in rejected if "unsupported" in r["reason"]]
    kinds = {(c.lo is None, c.hi is None) for c in contracts}
    assert (True, False) in kinds and (False, True) in kinds


# --- Equity indices (Kalshi) and single stocks (Polymarket), fixtures captured 2026-11-26 ---
STOCK_NOW = datetime(2026, 11, 26, 23, 0, tzinfo=timezone.utc)


def test_kalshi_index_above_series_parses_greater_or_equal_into_a_ladder():
    ms = load("kalshi_markets_KXINXU.json")["markets"]
    contracts, rejected = kalshi.parse_markets(ms, "SPX", False, STOCK_NOW)
    assert not [r for r in rejected if "unsupported" in r["reason"]]
    assert len(contracts) == 240 and all(c.kind == "above" for c in contracts)
    first = min(c.resolution_at for c in contracts)
    lad = build_ladder([c for c in contracts if c.resolution_at == first], max_spread=1.0)
    d = fit([p.strike for p in lad.points], [p.prob for p in lad.points], [p.weight for p in lad.points])
    assert 6000 < d.quantiles[2].value < 8500


def test_kalshi_nasdaq_series_and_index_range_series_parse():
    nq, _ = kalshi.parse_markets(load("kalshi_markets_KXNASDAQ100U.json")["markets"], "NDX", False, STOCK_NOW)
    rng, rej = kalshi.parse_markets(load("kalshi_markets_KXINX.json")["markets"], "SPX", True, STOCK_NOW)
    assert len(nq) == 200 and all(20_000 < c.strike < 35_000 for c in nq)
    assert len(rng) == 30 and not rej


def test_kalshi_index_strikes_scale_to_the_etf():
    contracts, _ = kalshi.parse_markets(load("kalshi_markets_KXINXU.json")["markets"], "SPX", False, STOCK_NOW)
    scaled = kalshi.scale_contracts(contracts[:3], 0.1, "SPY")
    assert [s.strike for s in scaled] == [round(c.strike * 0.1, 4) for c in contracts[:3]]
    assert all(s.asset == "SPY" and s.venue == "kalshi" for s in scaled)
    assert kalshi.ETF_INDEX == {"SPY": "SPX", "QQQ": "NDX"}


def test_polymarket_stock_events_parse_all_three_formats():
    events = load("polymarket_search_aapl_above.json")["events"]
    by_title = {}
    for ev in events:
        c, r = polymarket.parse_stock_event(ev, "AAPL", STOCK_NOW)
        assert not [x for x in r if x["reason"] != "market closed"], r
        by_title[ev["title"]] = c
    assert len(by_title) == 3
    eom = next(c for t, c in by_title.items() if "end of November" in t)
    assert {c.resolution_at for c in eom} == {datetime(2026, 11, 30, 21, tzinfo=timezone.utc)}
    assert all(c.asset == "AAPL" and c.kind == "above" and c.strike > 0 for cs in by_title.values() for c in cs)
    daily = next(c for t, c in by_title.items() if "on November 27" in t)
    assert sorted(c.strike for c in daily)[:3] == [340, 345, 350]


def test_polymarket_stock_rejects_other_tickers_and_resolved_events():
    ev = load("polymarket_search_aapl_above.json")["events"][0]
    assert polymarket.parse_stock_event(ev, "TSLA", STOCK_NOW)[0] == []
    later = datetime(2026, 12, 2, tzinfo=timezone.utc)
    assert polymarket.parse_stock_event(ev, "AAPL", later)[1][0]["reason"] == "event already resolved"
    bad = {**ev, "markets": [{**ev["markets"][0], "question": "Will Apple (AAPL) hit $400 soon?"}]}
    assert polymarket.parse_stock_event(bad, "AAPL", STOCK_NOW)[1][0]["reason"] == "question did not match strict regex"


def test_polymarket_stock_search_filters_past_end_dates_not_slugs():
    class FakeClient:
        def get(self, url, params):
            assert "slug" not in params and params["q"] == "MSFT above"
            body = {"events": [{"title": "Microsoft (MSFT) closes above ___ on September 3?", "endDate": "2026-09-03T20:00:00Z"},
                               {"title": "Microsoft (MSFT) closes above ___ on November 27?", "endDate": "2026-11-27T21:00:00Z"}]}

            class R:
                def raise_for_status(self):
                    pass

                def json(self):
                    return body
            return R()

    events = polymarket.search_stock_events("MSFT", FakeClient(), STOCK_NOW)
    assert [e["endDate"] for e in events] == ["2026-11-27T21:00:00Z"]
