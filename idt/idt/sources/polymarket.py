"""Polymarket discovery + 'above $K on D' ladder parsing (Gamma API, no auth)."""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import httpx

from idt.config import POLYMARKET_GAMMA
from idt.model.ladder import Contract

log = logging.getLogger(__name__)

VENUE = "polymarket"
NAMES = {"BTC": "Bitcoin", "ETH": "Ethereum"}
ET = ZoneInfo("America/New_York")

EVENT_RE = re.compile(r"^(Bitcoin|Ethereum) above ___ on ([A-Z][a-z]+ \d{1,2})\?$")
QUESTION_RE = re.compile(
    r"^Will the price of (Bitcoin|Ethereum) be above \$(\d{1,3}(?:,\d{3})*(?:\.\d+)?) on ([A-Z][a-z]+ \d{1,2})\?$"
)


def _ts(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def search_events(asset: str, client: httpx.Client) -> list[dict]:
    """All active events matching '<Name> above', following public-search pagination."""
    q = f"{NAMES[asset]} above"
    events, page = [], 1
    while True:
        r = client.get(f"{POLYMARKET_GAMMA}/public-search",
                       params={"q": q, "page": page, "events_status": "active"})
        r.raise_for_status()
        body = r.json()
        events += body.get("events") or []
        if not (body.get("pagination") or {}).get("hasMore") or page >= 10:
            return events
        page += 1


def parse_event(event: dict, asset: str, now: datetime) -> tuple[list[Contract], list[dict]]:
    """Return (contracts, rejected). Strike and date come only from the strict regexes."""
    rejected: list[dict] = []
    m = EVENT_RE.match(event.get("title", ""))
    if not m or m.group(1) != NAMES[asset]:
        return [], [{"id": event.get("id"), "title": event.get("title"), "reason": "event title not a price ladder"}]
    end = event.get("endDate")
    if not end or _ts(end) <= now:
        return [], [{"id": event.get("id"), "title": event.get("title"), "reason": "event already resolved"}]

    contracts = []
    for mk in event.get("markets") or []:
        question = mk.get("question", "")
        qm = QUESTION_RE.match(question)
        if not qm or qm.group(1) != NAMES[asset]:
            rejected.append({"id": mk.get("id"), "title": question, "reason": "question did not match strict regex"})
            continue
        resolution_at = _ts(mk.get("endDate") or end)
        if resolution_at.astimezone(ET).strftime("%B %-d") != qm.group(3):
            rejected.append({"id": mk.get("id"), "title": question,
                             "reason": f"title date {qm.group(3)} != endDate {resolution_at.isoformat()}"})
            continue
        if mk.get("closed") or not mk.get("active", True):
            rejected.append({"id": mk.get("id"), "title": question, "reason": "market closed"})
            continue
        # Gamma omits bestBid/bestAsk when that side of the book is empty.
        ask = mk.get("bestAsk")
        bid = mk.get("bestBid")
        token_id = _yes_token(mk)
        contracts.append(Contract(
            venue=VENUE,
            market_id=str(mk.get("conditionId") or mk.get("id")),
            asset=asset,
            resolution_at=resolution_at,
            kind="above",
            bid=float(bid) if bid is not None else 0.0,
            ask=float(ask) if ask is not None else 1.0,
            volume=float(mk.get("volumeNum") or 0.0),
            last=float(mk["lastTradePrice"]) if mk.get("lastTradePrice") is not None else None,
            strike=float(qm.group(2).replace(",", "")),
            rules=mk.get("description", ""),
            title=question,
            token_id=token_id,
        ))
    return contracts, rejected


def _yes_token(mk: dict) -> str | None:
    try:
        outcomes = json.loads(mk.get("outcomes") or "[]")
        tokens = json.loads(mk.get("clobTokenIds") or "[]")
        return tokens[outcomes.index("Yes")]
    except (ValueError, IndexError, TypeError):
        return None


def price_history(token_id: str, start: int, end: int, bucket_seconds: int,
                  client: httpx.Client) -> list[tuple[int, float]]:
    """Polymarket prices-history: one price per bucket (trade-based, not a two-sided quote)."""
    r = client.get("https://data-api.polymarket.com/v2/prices-history",
                   params={"token_id": token_id, "start": start, "end": end, "bucket_seconds": bucket_seconds})
    r.raise_for_status()
    return [(int(p["timestamp"]), float(p["price"])) for p in r.json().get("data") or []]


def fetch_contracts(asset: str, client: httpx.Client | None = None,
                    now: datetime | None = None) -> tuple[list[Contract], list[dict]]:
    now = now or datetime.now(timezone.utc)
    own = client is None
    client = client or httpx.Client(timeout=30)
    try:
        contracts, rejected = [], []
        for ev in search_events(asset, client):
            c, r = parse_event(ev, asset, now)
            contracts += c
            rejected += r
    finally:
        if own:
            client.close()
    for r in rejected:
        log.info("polymarket drop %s: %s", r["title"], r["reason"])
    return contracts, rejected


# Single stocks. Discovery is by public-search text plus a future endDate, never by slug: slugs are
# reused across years (aapl-above-in-november-2026 next to last year's), so a slug can name a dead event.
# Three formats were live on 2026-11-26 (fixtures/polymarket_search_aapl_above.json):
#   Will Apple (AAPL) close above $350 on November 27?
#   Will Apple (AAPL) finish week of November 23 above $315?
#   Will Apple (AAPL) close above $290 end of November?
_PRICE = r"\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)"
STOCK_QUESTION_RE = re.compile(
    r"^Will (?P<name>.+?) \((?P<ticker>[A-Z][A-Z.]{0,6})\) (?:"
    rf"close above {_PRICE.replace('(', '(?P<k1>', 1)} (?:on (?P<date>[A-Z][a-z]+ \d{{1,2}})|end of (?P<month>[A-Z][a-z]+))"
    rf"|finish week of (?P<week>[A-Z][a-z]+ \d{{1,2}}) above {_PRICE.replace('(', '(?P<k2>', 1)}"
    r")\?$"
)
# "above ___" and "above___" (no space) both appear; "_" is a word character, so no \b after "above".
STOCK_EVENT_RE = re.compile(r"\((?P<ticker>[A-Z][A-Z.]{0,6})\).*\babove\s*_{2,}")


def search_stock_events(ticker: str, client: httpx.Client, now: datetime | None = None) -> list[dict]:
    """Active '<TICKER> above' events whose endDate is still ahead."""
    now = now or datetime.now(timezone.utc)
    events, page = [], 1
    while True:
        r = client.get(f"{POLYMARKET_GAMMA}/public-search",
                       params={"q": f"{ticker} above", "page": page, "events_status": "active"})
        r.raise_for_status()
        body = r.json()
        events += body.get("events") or []
        if not (body.get("pagination") or {}).get("hasMore") or page >= 5:
            break
        page += 1
    return [e for e in events if e.get("endDate") and _ts(e["endDate"]) > now and not e.get("closed")]


def _stock_date_ok(qm: re.Match, resolution_at: datetime) -> bool:
    local = resolution_at.astimezone(ET)
    if qm.group("date"):
        return local.strftime("%B %-d") == qm.group("date")
    if qm.group("month"):
        return local.strftime("%B") == qm.group("month")
    # "finish week of November 23": the week's last trading day falls within the 7 days from its Monday.
    try:
        start = datetime.strptime(f"{qm.group('week')} {local.year}", "%B %d %Y").replace(tzinfo=ET)
    except ValueError:
        return False
    return 0 <= (local - start).days < 7


def parse_stock_event(event: dict, ticker: str, now: datetime) -> tuple[list[Contract], list[dict]]:
    """Contracts for one single-stock 'above' event; strike and date come only from the strict regex."""
    ticker = ticker.upper()
    title = event.get("title", "")
    em = STOCK_EVENT_RE.search(title)
    if not em or em.group("ticker") != ticker:
        return [], [{"id": event.get("id"), "title": title, "reason": "event title not a price ladder for this ticker"}]
    end = event.get("endDate")
    if not end or _ts(end) <= now:
        return [], [{"id": event.get("id"), "title": title, "reason": "event already resolved"}]

    contracts, rejected = [], []
    for mk in event.get("markets") or []:
        question = mk.get("question", "")
        qm = STOCK_QUESTION_RE.match(question)
        if not qm or qm.group("ticker") != ticker:
            rejected.append({"id": mk.get("id"), "title": question, "reason": "question did not match strict regex"})
            continue
        resolution_at = _ts(mk.get("endDate") or end)
        if resolution_at <= now:
            rejected.append({"id": mk.get("id"), "title": question, "reason": "market already resolved"})
            continue
        if not _stock_date_ok(qm, resolution_at):
            rejected.append({"id": mk.get("id"), "title": question,
                             "reason": f"title date != endDate {resolution_at.isoformat()}"})
            continue
        if mk.get("closed") or not mk.get("active", True):
            rejected.append({"id": mk.get("id"), "title": question, "reason": "market closed"})
            continue
        ask, bid = mk.get("bestAsk"), mk.get("bestBid")
        strike = qm.group("k1") or qm.group("k2")
        contracts.append(Contract(
            venue=VENUE,
            market_id=str(mk.get("conditionId") or mk.get("id")),
            asset=ticker,
            resolution_at=resolution_at,
            kind="above",
            bid=float(bid) if bid is not None else 0.0,
            ask=float(ask) if ask is not None else 1.0,
            volume=float(mk.get("volumeNum") or 0.0),
            last=float(mk["lastTradePrice"]) if mk.get("lastTradePrice") is not None else None,
            strike=float(strike.replace(",", "")),
            rules=mk.get("description", ""),
            title=question,
            token_id=_yes_token(mk),
        ))
    return contracts, rejected


def fetch_stock_contracts(ticker: str, client: httpx.Client | None = None,
                          now: datetime | None = None) -> tuple[list[Contract], list[dict]]:
    now = now or datetime.now(timezone.utc)
    own = client is None
    client = client or httpx.Client(timeout=30)
    try:
        contracts, rejected = [], []
        for ev in search_stock_events(ticker, client, now):
            c, r = parse_stock_event(ev, ticker, now)
            contracts += c
            rejected += r
    finally:
        if own:
            client.close()
    return contracts, rejected
