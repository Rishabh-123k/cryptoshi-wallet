"""Implied distributions for tokenised stocks: prediction-market ladders where they exist, a vol model otherwise."""
from __future__ import annotations

import logging
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import httpx

from idt import config
from idt.engine import CAVEATS, MIN_POINTS, TTLCache, describe
from idt.model.distribution import fit, prob_above
from idt.model.ladder import Contract, Ladder, build_ladder
from idt.model.stock_model import MIN_OBS, model_ladder, realized_vol
from idt.sources import kalshi, polymarket

log = logging.getLogger(__name__)

TM_MARKET = "https://api.truemarkets.co/v1/defi/market"
TICKER_RE = re.compile(r"^[A-Z][A-Z0-9.]{0,9}$")
# Which listing's TM price stands in for the underlying, in order. xStocks lists the most names.
SYMBOL_CANDIDATES = ("{u}X", "{u}ON", "{u}", "{u}C")
DEFAULT_HORIZON = timedelta(days=7)
MODEL_CAVEATS = [
    "This curve is a model, not a market: a lognormal fitted to realized volatility, with no drift and no event risk.",
    "Realized volatility looks backward; earnings, splits and news can move a stock far outside it.",
]

_spot_cache = TTLCache(15)
_history_cache = TTLCache(60 * 60)
_ladder_cache = TTLCache(60)
_symbol_cache = TTLCache(6 * 60 * 60)
_pinned_cache = TTLCache(10 * 60)


def check_ticker(underlying: str) -> str:
    u = underlying.upper()
    if not TICKER_RE.match(u):
        raise ValueError("underlying must be a ticker like AAPL")
    return u


def _points(body: dict) -> list[tuple[datetime, float]]:
    return [(datetime.fromisoformat(p["t"].replace("Z", "+00:00")), float(p["price"])) for p in body.get("points") or []]


def price_history(symbol: str, window: str, resolution: str) -> list[tuple[datetime, float]]:
    r = httpx.get(f"{TM_MARKET}/prices/history", params={"symbol": symbol, "window": window, "resolution": resolution},
                  timeout=30)
    r.raise_for_status()
    return _points(r.json())


def resolve_symbol(underlying: str, symbol: str | None = None) -> str:
    """The TM listing symbol priced for this underlying: the caller's, or the first candidate TM can price."""
    if symbol:
        # A pinned listing is used only while True Markets has price history for it. Its history service stopped
        # answering for many listings (2026-11-29: AAPLX 404s while AAPLC prices), so fall back to a sibling
        # listing of the same underlying rather than failing the whole page.
        pinned = symbol.upper()

        def check():
            try:
                return pinned if price_history(pinned, "1h", "5m") else None
            except httpx.HTTPError:
                return None
        if _pinned_cache.get(pinned, check):
            return pinned
        log.info("no TM price history for %s; pricing %s from another listing", pinned, underlying)

    def find():
        for pattern in SYMBOL_CANDIDATES:
            candidate = pattern.format(u=underlying)
            try:
                if price_history(candidate, "1h", "5m"):
                    return candidate
            except httpx.HTTPError:
                continue
        raise LookupError(f"True Markets has no price for any listing of {underlying}")
    return _symbol_cache.get(underlying, find)


def spot(underlying: str, symbol: str | None = None) -> dict:
    sym = resolve_symbol(underlying, symbol)

    def get():
        pts = price_history(sym, "1h", "5m")
        if not pts:
            raise LookupError(f"no recent price for {sym}")
        t, p = pts[-1]
        return {"underlying": underlying, "symbol": sym, "mid": p, "taken_at": t.isoformat(),
                "source": f"True Markets market data, {sym} last 5m point"}
    return _spot_cache.get(sym, get)


def volatility(symbol: str) -> tuple[float, int]:
    return _history_cache.get(("vol", symbol), lambda: realized_vol(price_history(symbol, "90d", "1d")))


def _index_scale(etf: str, index_ladders: list[Ladder], etf_spot: float | None) -> tuple[float, str]:
    """ETF dollars per index point, read off the soonest index ladder's median (about the index level now)."""
    if etf_spot and index_ladders:
        lad = min(index_ladders, key=lambda x: x.resolution_at)
        d = fit([p.strike for p in lad.points], [p.prob for p in lad.points], [p.weight for p in lad.points])
        median = d.quantiles[2].value
        if median:
            return etf_spot / median, f"{etf} spot / soonest {kalshi.ETF_INDEX[etf]} ladder median ({median:,.2f})"
    return kalshi.DEFAULT_ETF_SCALE[etf], "fixed ETF/index ratio observed 2026-11-26"


def _group(contracts: list[Contract]) -> list[Ladder]:
    groups: dict[tuple, list[Contract]] = defaultdict(list)
    for c in contracts:
        groups[(c.venue, c.resolution_at)].append(c)
    out = []
    for (_, _), cs in sorted(groups.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        lad = build_ladder(cs, max_spread=config.MAX_SPREAD, min_volume=config.MIN_VOLUME)
        if len(lad.points) >= MIN_POINTS:
            out.append(lad)
    return out


def market_ladders(underlying: str, etf_spot: float | None = None) -> tuple[list[Ladder], dict]:
    """Venue ladders for the underlying, plus notes on scaling and on any venue that failed."""
    def get():
        notes: dict = {"errors": []}
        contracts: list[Contract] = []
        with httpx.Client(timeout=30) as client:
            try:
                contracts += polymarket.fetch_stock_contracts(underlying, client)[0]
            except httpx.HTTPError as e:
                notes["errors"].append(f"polymarket: {e}")
            if underlying in kalshi.ETF_INDEX:
                try:
                    raw, _ = kalshi.fetch_index_contracts(kalshi.ETF_INDEX[underlying], client)
                    scale, how = _index_scale(underlying, _group(raw), etf_spot)
                    contracts += kalshi.scale_contracts(raw, scale, underlying)
                    notes["index_scale"] = {"index": kalshi.ETF_INDEX[underlying], "factor": scale, "method": how}
                except httpx.HTTPError as e:
                    notes["errors"].append(f"kalshi: {e}")
        return _group(contracts), notes
    return _ladder_cache.get(underlying, get)


_DURATION_RE = re.compile(r"^(\d{1,3})([hdw])$")


def parse_horizon(horizon: str | None, now: datetime) -> datetime | None:
    """'next' (or none) means the soonest market ladder; '6h', '1d', '2w' a span from now; else an ISO time."""
    if not horizon or horizon == "next":
        return None
    m = _DURATION_RE.match(horizon)
    if m:
        n, unit = int(m.group(1)), m.group(2)
        return now + {"h": timedelta(hours=n), "d": timedelta(days=n), "w": timedelta(weeks=n)}[unit]
    try:
        t = datetime.fromisoformat(horizon.replace("Z", "+00:00"))
    except ValueError as e:
        raise ValueError("horizon must be 'next', a span like 1d or 2w, or an ISO datetime") from e
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    if t <= now:
        raise ValueError("horizon must be in the future")
    return t


def pick_ladder(ladders: list[Ladder], target: datetime | None, now: datetime) -> Ladder | None:
    """The soonest future ladder for 'next'; otherwise the closest to target within max(12h, 25% of the span)."""
    future = [x for x in ladders if x.resolution_at > now]
    if not future:
        return None
    if target is None:
        return min(future, key=lambda x: (x.resolution_at, -len(x.points)))
    tolerance = max(timedelta(hours=12), (target - now) * 0.25)
    best = min(future, key=lambda x: (abs(x.resolution_at - target), -len(x.points)))
    return best if abs(best.resolution_at - target) <= tolerance else None


def ladder(underlying: str, horizon: str | None = "next", symbol: str | None = None,
           now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    underlying = check_ticker(underlying)
    target = parse_horizon(horizon, now)
    s = spot(underlying, symbol)
    ladders, notes = market_ladders(underlying, s["mid"])
    chosen = pick_ladder(ladders, target, now)
    model = None
    if chosen is None:
        sigma, n_obs = volatility(s["symbol"])
        chosen = model_ladder(underlying, s["mid"], sigma, now, (target or now + DEFAULT_HORIZON).replace(microsecond=0))
        model = {"sigma_annual": sigma, "n_returns": n_obs, "drift": 0.0, "weak_estimate": n_obs < MIN_OBS,
                 "history": f"{s['symbol']} 90d daily, True Markets"}
    d = describe(chosen, s["mid"])
    d["caveats"] = CAVEATS + (MODEL_CAVEATS if model else [])
    return {
        "underlying": underlying,
        "symbol": s["symbol"],
        "source": "model" if model else "market",
        "venue": chosen.venue,
        "resolution_at": chosen.resolution_at.isoformat(),
        "horizon": horizon or "next",
        "spot": s,
        "model": model,
        "index_scale": notes.get("index_scale") if not model and chosen.venue.startswith("kalshi") else None,
        "available": [{"venue": x.venue, "resolution_at": x.resolution_at.isoformat(), "n_points": len(x.points)}
                      for x in ladders if x.resolution_at > now],
        "source_errors": notes["errors"],
        "distribution": d,
    }


def cents(p: float) -> int:
    """A probability as a 1-99 cent price, so neither side ever reads as free or certain."""
    return min(99, max(1, round(p * 100)))


def contracts_from(distribution: dict) -> list[dict]:
    """YES = P(above K) on the fitted curve; NO = 100 - YES cents. Bid/ask come from the venue when it has them."""
    ks = [p["strike"] for p in distribution["points"]]
    fitted = [p["fitted"] for p in distribution["points"]]
    out = []
    for p in distribution["points"]:
        pa = prob_above(ks, fitted, p["strike"])
        yes = cents(pa.prob)
        out.append({
            "strike": p["strike"], "prob": pa.prob, "yes_cents": yes, "no_cents": 100 - yes,
            "yes_bid_cents": None if p.get("bid") is None else round(p["bid"] * 100),
            "yes_ask_cents": None if p.get("ask") is None else round(p["ask"] * 100),
            "market_ids": p.get("market_ids", []),
        })
    return out


def contracts(underlying: str, horizon: str | None = "next", symbol: str | None = None,
              now: datetime | None = None) -> dict:
    lad = ladder(underlying, horizon, symbol, now)
    d = lad["distribution"]
    return {k: lad[k] for k in ("underlying", "symbol", "source", "venue", "resolution_at", "horizon", "spot", "model")} | {
        "median": next((q["value"] for q in d["quantiles"] if abs(q["q"] - 0.5) < 1e-9), None),
        "contracts": contracts_from(d),
    }


def catalog(underlying: str) -> list[dict]:
    underlying = check_ticker(underlying)
    s = spot(underlying)
    return [{"venue": x.venue, "resolution_at": x.resolution_at.isoformat(), "n_points": len(x.points),
             "n_dropped": len(x.dropped)} for x in market_ladders(underlying, s["mid"])[0]]


def distribution(underlying: str, venue: str, resolution_at: str) -> dict | None:
    underlying = check_ticker(underlying)
    s = spot(underlying)
    target = datetime.fromisoformat(resolution_at)
    lad = next((x for x in market_ladders(underlying, s["mid"])[0] if x.venue == venue and x.resolution_at == target), None)
    return None if lad is None else {**describe(lad, s["mid"]), "spot": s}


def price_at(symbol: str, when: datetime, now: datetime | None = None) -> float | None:
    """TM price at or just before `when` (within 6h), for resolving a view."""
    now = now or datetime.now(timezone.utc)
    age = now - when
    window, resolution = (("1d", "5m") if age < timedelta(hours=20) else ("7d", "1h") if age < timedelta(days=6)
                          else ("30d", "1h") if age < timedelta(days=29) else ("90d", "1d"))
    pts = [(t, p) for t, p in price_history(symbol, window, resolution) if t <= when]
    if not pts:
        return None
    t, p = pts[-1]
    return p if when - t <= timedelta(hours=6) else None
