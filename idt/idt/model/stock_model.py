"""Lognormal survival ladder from realized volatility, for stocks with no prediction-market ladder.

It emits the same Ladder/SurvivalPoint shape the venue parsers do, so distribution.fit, prob_above,
quantile and shift.compare run on it unchanged. It is a model, not a market: the API labels it
`source: "model"` and the caveats say so.
"""
from __future__ import annotations

import math
from datetime import datetime

from idt.model.ladder import Ladder, SurvivalPoint

VENUE = "model"
YEAR_S = 365.25 * 24 * 3600
# Tokenised stocks trade on-chain around the clock, so volatility is annualized over calendar time.
MIN_VOL, MAX_VOL, DEFAULT_VOL = 0.05, 3.0, 0.35
MIN_OBS = 10
# Strikes span spot * exp(±WIDTH_SD sd), enough that the outer survival values sit near 1 and 0.
WIDTH_SD = 2.5
DEFAULT_STRIKES = 21


def realized_vol(points: list[tuple[datetime, float]]) -> tuple[float, int]:
    """Annualized volatility of log returns, each scaled by its own time step. (sigma, n returns).

    Too short a history returns DEFAULT_VOL with n < MIN_OBS so callers can say the estimate is weak.
    """
    pts = sorted((t, p) for t, p in points if p and p > 0)
    scaled = []
    for (t0, p0), (t1, p1) in zip(pts, pts[1:]):
        dt = (t1 - t0).total_seconds() / YEAR_S
        if dt <= 0:
            continue
        scaled.append(math.log(p1 / p0) / math.sqrt(dt))
    n = len(scaled)
    if n < MIN_OBS:
        return DEFAULT_VOL, n
    mean = sum(scaled) / n
    var = sum((x - mean) ** 2 for x in scaled) / (n - 1)
    return min(max(math.sqrt(var), MIN_VOL), MAX_VOL), n


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def survival(spot: float, sigma: float, t_years: float, strikes: list[float], drift: float = 0.0) -> list[float]:
    """P(S_T > K) under GBM with annual drift `drift`: N(d2), d2 = (ln(S/K) + (drift - σ²/2)T) / (σ√T)."""
    if spot <= 0 or sigma <= 0 or t_years <= 0:
        raise ValueError("spot, sigma and horizon must be positive")
    sd = sigma * math.sqrt(t_years)
    mu = (drift - sigma ** 2 / 2) * t_years
    return [_norm_cdf((math.log(spot / k) + mu) / sd) if k > 0 else 1.0 for k in strikes]


def _nice_step(raw: float) -> float:
    """Round a step up to 1, 2, 2.5 or 5 times a power of ten, so strikes read like listed ones."""
    if raw <= 0:
        return 1.0
    mag = 10 ** math.floor(math.log10(raw))
    for m in (1, 2, 2.5, 5, 10):
        if raw <= m * mag:
            return m * mag
    return 10 * mag


def strike_grid(spot: float, sigma: float, t_years: float, n: int = DEFAULT_STRIKES) -> list[float]:
    sd = sigma * math.sqrt(t_years)
    lo, hi = spot * math.exp(-WIDTH_SD * sd), spot * math.exp(WIDTH_SD * sd)
    step = _nice_step((hi - lo) / max(n - 1, 1))
    first = math.floor(lo / step) * step
    out, k = [], first
    while k <= hi + step / 2 and len(out) < n + 2:
        if k > 0:
            out.append(round(k, 6))
        k += step
    return sorted(set(out))


def model_ladder(underlying: str, spot: float, sigma: float, now: datetime, resolution_at: datetime,
                 drift: float = 0.0, n: int = DEFAULT_STRIKES, strikes: list[float] | None = None) -> Ladder:
    t = (resolution_at - now).total_seconds() / YEAR_S
    if t <= 0:
        raise ValueError("resolution_at must be in the future")
    ks = strikes or strike_grid(spot, sigma, t, n)
    probs = survival(spot, sigma, t, ks, drift)
    points = [SurvivalPoint(k, p, 1.0, [f"model:{underlying}:{k:g}"]) for k, p in zip(ks, probs)]
    rules = (f"Model, not a market: lognormal with {sigma:.1%} annualized realized volatility from True Markets "
             f"price history, drift {drift:.1%}, spot {spot:,.2f}, horizon {t * 365.25:.1f} days.")
    return Ladder(underlying, VENUE, resolution_at, points, [], rules, None)
