from datetime import datetime, timedelta, timezone

import pytest

from idt import stocks, views
from idt.engine import describe
from idt.model.ladder import Ladder, SurvivalPoint
from idt.model.stock_model import model_ladder

NOW = datetime(2026, 11, 26, 23, 0, tzinfo=timezone.utc)


def lad(hours: float, n: int = 5) -> Ladder:
    pts = [SurvivalPoint(100.0 + i, 0.9 - i * 0.2, 1.0, [f"m{i}"]) for i in range(n)]
    return Ladder("AAPL", "polymarket", NOW + timedelta(hours=hours), pts)


def test_parse_horizon():
    assert stocks.parse_horizon("next", NOW) is None
    assert stocks.parse_horizon("2w", NOW) == NOW + timedelta(weeks=2)
    assert stocks.parse_horizon("2026-11-30T21:00:00Z", NOW) == datetime(2026, 11, 30, 21, tzinfo=timezone.utc)
    for bad in ("soon", "2026-11-01T00:00:00Z"):
        with pytest.raises(ValueError):
            stocks.parse_horizon(bad, NOW)


def test_pick_ladder_prefers_the_soonest_or_the_closest_within_tolerance():
    ladders = [lad(-1), lad(22), lad(94)]
    assert stocks.pick_ladder(ladders, None, NOW).resolution_at == NOW + timedelta(hours=22)
    assert stocks.pick_ladder(ladders, NOW + timedelta(days=4), NOW).resolution_at == NOW + timedelta(hours=94)
    # 30 days out: nothing within 25% of the span, so the caller falls back to the model.
    assert stocks.pick_ladder(ladders, NOW + timedelta(days=30), NOW) is None
    assert stocks.pick_ladder([lad(-1)], None, NOW) is None


def test_contracts_are_yes_prob_above_and_no_its_complement_in_cents():
    d = describe(model_ladder("AAPL", 355.0, 0.25, NOW, NOW + timedelta(days=7)), 355.0)
    cs = stocks.contracts_from(d)
    assert all(c["yes_cents"] + c["no_cents"] == 100 for c in cs)
    assert all(1 <= c["yes_cents"] <= 99 for c in cs)
    yes = [c["yes_cents"] for c in cs]
    assert yes == sorted(yes, reverse=True)
    mid = min(cs, key=lambda c: abs(c["strike"] - 355))
    assert 40 <= mid["yes_cents"] <= 60


def test_ticker_validation():
    assert stocks.check_ticker("brk.b") == "BRK.B"
    with pytest.raises(ValueError):
        stocks.check_ticker("AAPL; DROP")


VIEW = {"underlying": "AAPL", "strike": 360.0, "side": "yes", "prob": 0.42, "resolves_at": "2026-11-27T21:00:00+00:00",
        "source": "market"}


def test_view_outcome_open_won_lost_and_unresolved():
    before, after = datetime(2026, 11, 27, tzinfo=timezone.utc), datetime(2026, 11, 28, tzinfo=timezone.utc)
    assert views.outcome(VIEW, None, before)["status"] == "open"
    won = views.outcome(VIEW, 361.0, after)
    assert won["status"] == "won" and won["entry_cents"] == 42 and won["pnl_cents"] == 58
    # Exactly at the strike is not above, as on Polymarket.
    assert views.outcome(VIEW, 360.0, after)["status"] == "lost"
    assert views.outcome({**VIEW, "side": "no"}, 350.0, after)["status"] == "won"
    assert views.outcome(VIEW, None, after)["status"] == "unresolved"


def test_view_resolve_uses_a_stored_final_outcome_and_survives_price_errors():
    after = datetime(2026, 11, 28, tzinfo=timezone.utc)
    stored = {"status": "lost"}
    assert views.resolve(VIEW, "AAPLX", stored, after, lambda s, t: 999.0) is stored
    calls = []
    got = views.resolve(VIEW, "AAPLX", None, after, lambda s, t: calls.append((s, t)) or 365.0)
    assert got["status"] == "won" and calls == [("AAPLX", datetime(2026, 11, 27, 21, tzinfo=timezone.utc))]

    def boom(s, t):
        raise RuntimeError("market data down")
    assert views.resolve(VIEW, "AAPLX", None, after, boom)["status"] == "unresolved"
    assert views.resolve(None, "AAPLX", None, after, boom) is None
