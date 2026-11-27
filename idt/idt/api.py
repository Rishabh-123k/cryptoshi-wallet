"""HTTP engine for the web app. Tensho's server proxies /api/idt/* here."""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from idt import engine, evidence, queries, stocks, views
from idt.rag import answer
from idt.store import active as store
from idt.store.common import StoreUnavailable

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)

# Crypto assets with stored snapshots, shift detection and evidence. Stocks are any other ticker.
CRYPTO_ASSETS = ("BTC", "ETH")
ASSETS = CRYPTO_ASSETS

app = FastAPI(title="IDT engine")

STORE_HEADER = "X-IDT-Store"


@app.exception_handler(StoreUnavailable)
def store_unavailable(_: Request, e: StoreUnavailable) -> JSONResponse:
    """Only reachable with IDT_STORE=snowflake (auto falls back to SQLite): a clear 503, never a 500."""
    return JSONResponse(status_code=503, content={"detail": f"journal storage is unavailable: {e}",
                                                  "code": "store_unavailable"})


def _tag(response: Response) -> str:
    """Reports the backend serving this request, as a header (list bodies stay lists)."""
    name = store.name()
    response.headers[STORE_HEADER] = name
    return name


def resolve_asset(asset: str) -> tuple[Literal["crypto", "stock"], str]:
    a = asset.upper()
    if a in CRYPTO_ASSETS:
        return "crypto", a
    if stocks.TICKER_RE.match(a):
        return "stock", a
    raise HTTPException(400, f"asset must be one of {CRYPTO_ASSETS} or a stock ticker like AAPL")


def _asset(asset: str) -> str:
    """Crypto only: snapshots, shifts, evidence and CeFi quotes exist for BTC and ETH alone."""
    kind, a = resolve_asset(asset)
    if kind != "crypto":
        raise HTTPException(400, f"{a}: shifts, evidence and quotes cover {CRYPTO_ASSETS} only; "
                                 "use /api/idt/stocks/ladder for stocks")
    return a


def _stock_call(fn, *args):
    try:
        return fn(*args)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except httpx.HTTPError as e:
        raise HTTPException(503, f"market data unavailable: {e}") from e


@app.get("/api/idt/health")
def health() -> dict:
    return {"ok": True}


@app.get("/internal/store")
def store_status(response: Response) -> dict:
    _tag(response)
    return store.status()


@app.get("/api/idt/ladders")
def ladders(asset: str = "BTC") -> list[dict]:
    kind, a = resolve_asset(asset)
    return engine.catalog(a) if kind == "crypto" else _stock_call(stocks.catalog, a)


@app.get("/api/idt/distribution")
def distribution(asset: str = "BTC", venue: str = Query(...), resolution_at: str = Query(...)) -> dict:
    kind, a = resolve_asset(asset)
    d = engine.distribution(a, venue, resolution_at) if kind == "crypto" else _stock_call(
        stocks.distribution, a, venue, resolution_at)
    if d is None:
        raise HTTPException(404, "no ladder for that venue and date")
    return d


@app.get("/api/idt/spot")
def spot(asset: str = "BTC") -> dict:
    kind, a = resolve_asset(asset)
    return engine.spot(a) if kind == "crypto" else _stock_call(stocks.spot, a)


@app.get("/api/idt/stocks/ladder")
def stock_ladder(underlying: str, horizon: str = "next", symbol: str | None = None) -> dict:
    """The implied distribution for a stock: a venue ladder when one resolves near the horizon, else the vol model."""
    return _stock_call(stocks.ladder, underlying, horizon, symbol)


@app.get("/api/idt/stocks/contracts")
def stock_contracts(underlying: str, horizon: str = "next", symbol: str | None = None) -> dict:
    """YES/NO prices per strike: YES = P(above K) in cents, NO = 100 - YES."""
    return _stock_call(stocks.contracts, underlying, horizon, symbol)


@app.get("/api/idt/shifts")
def shifts(response: Response, asset: str = "BTC", hours: float = Query(24, gt=0, le=24 * 14)) -> list[dict]:
    a = _asset(asset)
    _tag(response)
    return queries.list_shifts(a, hours)


@app.get("/api/idt/shifts/{event_id}")
def shift(event_id: str, response: Response) -> dict:
    _tag(response)
    d = queries.shift_detail(event_id)
    if d is None:
        raise HTTPException(404, "no such shift event")
    return d


@app.get("/api/idt/evidence")
def get_evidence(response: Response, asset: str = "BTC") -> dict:
    a = _asset(asset)
    _tag(response)
    return evidence.evidence(a)


# /internal/* is called only by the app server (the browser proxy forwards /api/idt/* alone).

@app.get("/internal/quote")
def cefi_quote(asset: str, side: Literal["buy", "sell"], usd: float = Query(gt=0, le=10_000)) -> dict:
    """A CeFi compute_quote for dry-run simulation when the wallet can't fill a DeFi order."""
    return engine.truemarkets_quote(_asset(asset), side, usd)


@app.get("/internal/evidence/version")
def evidence_version(asset: str, response: Response) -> dict:
    a = _asset(asset)
    return {"asset": a, "version": evidence.version(a), "store": _tag(response)}


class ViewIn(BaseModel):
    underlying: str = Field(pattern=r"^[A-Za-z0-9.]{1,12}$")
    strike: float = Field(gt=0)
    side: Literal["yes", "no"]
    prob: float = Field(ge=0, le=1)
    resolves_at: datetime
    source: Literal["market", "model"]


class TradeIn(BaseModel):
    trade_id: str = Field(min_length=8, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    asset: str
    symbol: str | None = Field(default=None, max_length=32)
    asset_class: Literal["crypto", "stock"] | None = None
    view: ViewIn | None = None
    side: Literal["buy", "sell"]
    usd_amount: float = Field(gt=0)
    status: str
    dry_run: bool
    order_id: str | None = None
    quote: dict | None = None
    # Both null for assets without stored snapshots (stocks, crypto other than BTC/ETH).
    version: str | None = None
    snapshot_id: str | None = None
    event_id: str | None = None
    cited_post_ids: list[str] = Field(default_factory=list, max_length=20)
    rationale: str | None = Field(default=None, max_length=1000)


def _view_json(v: ViewIn | None) -> dict | None:
    return None if v is None else {**v.model_dump(), "underlying": v.underlying.upper(),
                                   "resolves_at": v.resolves_at.astimezone(timezone.utc).isoformat()}


@app.post("/internal/trades")
def record_trade(t: TradeIn) -> dict:
    kind, asset = resolve_asset(t.asset)
    if t.snapshot_id is None:
        # No ladder evidence to bind to. BTC/ETH trades always carry it, so its absence there is a bug upstream.
        if kind == "crypto":
            raise HTTPException(409, "BTC and ETH trades must carry the confirmed evidence snapshot")
        store.insert_trade({**t.model_dump(), "asset": asset, "view": _view_json(t.view), "evidence": None})
        return {"trade_id": t.trade_id}
    asset = _asset(t.asset)
    snap = store.snapshot_meta(t.snapshot_id)
    if not snap or snap["asset"] != asset or snap["source"] != "live" or snap["run_id"] != t.version:
        raise HTTPException(409, "evidence snapshot doesn't match the confirmed evidence version")
    if t.event_id and not store.shift_event_exists(t.event_id, asset):
        raise HTTPException(409, "unknown shift event for this asset")
    ev = evidence.evidence(asset)
    store.insert_trade({**t.model_dump(), "asset": asset, "view": _view_json(t.view), "evidence": {
        "version": t.version, "ladders": ev["ladders"], "event": ev["event"]}})
    return {"trade_id": t.trade_id}


class TradeUpdate(BaseModel):
    status: str
    order_id: str | None = None
    error: str | None = Field(default=None, max_length=2000)


@app.patch("/internal/trades/{trade_id}")
def patch_trade(trade_id: str, u: TradeUpdate) -> dict:
    store.update_trade(trade_id, u.status, u.order_id, u.error)
    return {"trade_id": trade_id, "status": u.status}


@app.get("/internal/trades/total")
def trades_total(response: Response) -> dict:
    return {"total_usd": store.live_trades_total_usd(), "store": _tag(response)}


def _iso(v) -> str | None:
    return v.isoformat() if v is not None else None


def journal_view(r: dict, now: datetime, price_at=stocks.price_at) -> dict | None:
    """The row's view with its outcome against TM spot; a newly final outcome is stored once."""
    view = r.get("view_json")
    if not view:
        return None
    stored = r.get("view_outcome_json")
    result = views.resolve(view, r.get("symbol"), stored, now, price_at)
    if result and result.get("status") in ("won", "lost") and stored != result:
        try:
            store.set_view_outcome(r["trade_id"], result)
        except Exception:  # noqa: BLE001 - the outcome is recomputed next read
            log.exception("storing view outcome failed for %s", r["trade_id"])
    return {**view, "outcome": result}


@app.get("/internal/journal")
def get_journal(customer_id: str, response: Response) -> list[dict]:
    _tag(response)
    out = []
    now = datetime.now(timezone.utc)
    for r in store.journal(customer_id):
        has_snapshot = r.get("resolution_date") is not None
        out.append({
            "trade_id": r["trade_id"], "created_at": r["created_at"].isoformat(), "asset": r["asset"],
            "symbol": r.get("symbol"), "asset_class": r.get("asset_class") or "crypto",
            "side": r["side"], "usd_amount": r["usd_amount"], "quote": r["quote_json"], "order_id": r["order_id"],
            "status": r["status"], "dry_run": r["dry_run"], "rationale": r["rationale"], "error": r["error"],
            "snapshot_id": r["snapshot_id"], "venue": r.get("venue"), "resolution_at": _iso(r.get("resolution_date")),
            "snapshot_taken_at": _iso(r.get("snapshot_taken_at")), "event_id": r["event_id"],
            "cited_post_ids": r["cited_post_ids"] or [], "evidence": r["evidence_json"],
            "thesis": evidence.thesis(r) if has_snapshot else None,
            "view": journal_view(r, now),
        })
    return out


class AskBody(BaseModel):
    question: str = Field(min_length=3, max_length=500)


@app.post("/api/idt/ask")
def ask(body: AskBody, response: Response) -> dict:
    _tag(response)
    return answer.ask(body.question)
