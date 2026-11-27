"""Resolve a journaled view ("AAPL above $260 by Fri, YES at 42c") against True Markets spot."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Callable


def _ts(s: str) -> datetime:
    t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def outcome(view: dict, price: float | None, now: datetime) -> dict:
    """open before resolves_at; won/lost after it; unresolved when no price could be read.

    Like the Polymarket rules, a close exactly at the strike counts as not above.
    """
    resolves = _ts(view["resolves_at"])
    base = {"resolves_at": resolves.isoformat(), "strike": view["strike"], "side": view["side"]}
    if now < resolves:
        return {**base, "status": "open"}
    if price is None:
        return {**base, "status": "unresolved", "reason": "no True Markets price near resolves_at"}
    above = price > float(view["strike"])
    won = above if view["side"] == "yes" else not above
    prob = float(view.get("prob") or 0)
    # What the view paid in cents per contract, and what it would have returned per contract at resolution.
    cost = round((prob if view["side"] == "yes" else 1 - prob) * 100)
    return {**base, "status": "won" if won else "lost", "price_at_resolution": price, "above": above,
            "entry_cents": cost, "pnl_cents": (100 - cost) if won else -cost}


def resolve(view: dict | None, symbol: str | None, stored: dict | None, now: datetime,
            price_at: Callable[[str, datetime], float | None]) -> dict | None:
    """The outcome to show: a stored final one if there is one, otherwise computed (and final once resolved)."""
    if not view:
        return None
    if stored and stored.get("status") in ("won", "lost"):
        return stored
    resolves = _ts(view["resolves_at"])
    if now < resolves or not symbol:
        return outcome(view, None, now) if now < resolves else {**outcome(view, None, now), "reason": "no symbol journaled"}
    try:
        price = price_at(symbol, resolves)
    except Exception:  # noqa: BLE001 - a market-data hiccup leaves the view unresolved for now
        price = None
    return outcome(view, price, now)
