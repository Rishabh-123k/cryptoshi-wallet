import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from idt.engine import describe
from idt.model.distribution import fit, prob_above, quantile
from idt.model.shift import compare
from idt.model.stock_model import (DEFAULT_VOL, MIN_OBS, VENUE, model_ladder, realized_vol, strike_grid,
                                   survival)

FX = Path(__file__).resolve().parent.parent / "fixtures"
NOW = datetime(2026, 11, 26, 23, 0, tzinfo=timezone.utc)
WEEK = NOW + timedelta(days=7)


def aaplx_history():
    body = json.loads((FX / "truemarkets_history_AAPLX_90d.json").read_text())
    return [(datetime.fromisoformat(p["t"].replace("Z", "+00:00")), float(p["price"])) for p in body["points"]]


def test_survival_is_monotone_and_spans_zero_to_one():
    lad = model_ladder("AAPL", 355.0, 0.25, NOW, WEEK)
    probs = [p.prob for p in lad.points]
    assert all(a > b for a, b in zip(probs, probs[1:]))
    assert probs[0] > 0.98 and probs[-1] < 0.02
    assert lad.venue == VENUE and lad.asset == "AAPL"


def test_median_sits_at_spot_with_zero_drift():
    spot = 355.0
    lad = model_ladder("AAPL", spot, 0.30, NOW, WEEK, drift=0.0)
    d = fit([p.strike for p in lad.points], [p.prob for p in lad.points], [p.weight for p in lad.points])
    median = quantile(d.strikes, d.fitted, 0.5).value
    # GBM median is spot * exp(-sigma^2 T / 2): within a fraction of a percent for a week.
    assert median == pytest.approx(spot, rel=0.005)
    assert prob_above(d.strikes, d.fitted, spot).prob == pytest.approx(0.5, abs=0.02)


def test_positive_drift_lifts_the_curve():
    ks = [300.0, 355.0, 400.0]
    flat, up = survival(355, 0.3, 0.25, ks), survival(355, 0.3, 0.25, ks, drift=0.2)
    assert all(u > f for u, f in zip(up, flat))


def test_strike_grid_uses_round_steps_around_spot():
    ks = strike_grid(355.0, 0.25, 7 / 365.25)
    steps = {round(b - a, 6) for a, b in zip(ks, ks[1:])}
    assert len(steps) == 1 and steps.pop() in (1, 2, 2.5, 5, 10)
    assert ks[0] < 355 < ks[-1]


def test_realized_vol_from_tm_history_is_plausible():
    sigma, n = realized_vol(aaplx_history())
    assert n >= 80
    assert 0.05 < sigma < 1.0


def test_realized_vol_recovers_a_known_volatility():
    t0, sigma, price, pts = NOW, 0.4, 100.0, []
    for i in range(200):
        pts.append((t0 + timedelta(days=i), price))
        price *= math.exp(sigma * math.sqrt(1 / 365.25) * (1 if i % 2 else -1))
    est, _ = realized_vol(pts)
    assert est == pytest.approx(sigma, rel=0.02)


def test_short_history_falls_back_and_says_so():
    sigma, n = realized_vol(aaplx_history()[:5])
    assert sigma == DEFAULT_VOL and n < MIN_OBS


def test_model_ladder_runs_through_describe_and_shift_compare():
    a = describe(model_ladder("AAPL", 355.0, 0.25, NOW, WEEK), 355.0)
    b = describe(model_ladder("AAPL", 365.0, 0.25, NOW, WEEK, strikes=[p["strike"] for p in a["points"]]), 365.0)
    m = compare(a, b, 355.0)
    assert m.d_median and m.d_median > 0
    assert m.d_p_above_spot and m.d_p_above_spot > 0
    assert a["p_above_spot"]["prob"] == pytest.approx(0.5, abs=0.02)


def test_rejects_a_past_horizon():
    with pytest.raises(ValueError):
        model_ladder("AAPL", 355.0, 0.25, NOW, NOW - timedelta(hours=1))
