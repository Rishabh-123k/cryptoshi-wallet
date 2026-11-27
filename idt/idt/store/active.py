"""The store the engine uses: Snowflake when it's reachable, SQLite otherwise.

IDT_STORE=auto (default) tries Snowflake once with a short login timeout. A failure is cached for
STORE_RETRY_SECONDS (10 minutes) and every call in that time goes to SQLite. IDT_STORE=snowflake or
IDT_STORE=sqlite pins one backend; a pinned Snowflake that can't be reached raises StoreUnavailable,
which the API maps to 503.

Call any store function on this module (store.journal(...), store.insert_trade(...)); name() reports
which backend serves the calls right now.
"""
from __future__ import annotations

import logging
import threading
import time
from types import ModuleType
from typing import Any, Callable

from idt import config
from idt.store import snowflake, sqlite
from idt.store.common import CortexUnavailable, StoreUnavailable, new_id, snapshot_text  # noqa: F401

log = logging.getLogger(__name__)

OPS = (
    "ensure_schema", "insert_snapshots", "latest_live_run", "load_snapshot", "latest_snapshots", "insert_shift_event",
    "set_xsearch_status", "insert_xsearch_run", "upsert_posts", "link_event_posts", "delete_backfill",
    "count_backfill", "event_post_sentiment", "embed_pending", "insert_trade", "update_trade", "set_view_outcome",
    "snapshot_meta", "journal", "shift_event_exists", "latest_event", "event_top_posts", "list_shift_rows",
    "shift_event", "event_links", "xsearch_runs", "search_events", "search_posts", "complete",
)

_lock = threading.Lock()
_down_until = 0.0
_down_reason: str | None = None


def mode() -> str:
    m = (config.IDT_STORE or "auto").lower()
    return m if m in ("auto", "snowflake", "sqlite") else "auto"


def mark_down(reason: str) -> None:
    global _down_until, _down_reason
    with _lock:
        if time.monotonic() >= _down_until:
            log.warning("Snowflake unavailable, using SQLite for %.0fs: %s", config.STORE_RETRY_SECONDS, reason)
        _down_until = time.monotonic() + config.STORE_RETRY_SECONDS
        _down_reason = reason


def reset() -> None:
    """Forget a cached failure (tests, or after fixing credentials)."""
    global _down_until, _down_reason
    with _lock:
        _down_until, _down_reason = 0.0, None


def status() -> dict:
    return {"mode": mode(), "store": name(), "snowflake_down_reason": _down_reason if _snowflake_cached_down() else None}


def _snowflake_cached_down() -> bool:
    return time.monotonic() < _down_until


def backend() -> ModuleType:
    m = mode()
    if m == "sqlite":
        return sqlite
    if m == "snowflake":
        return snowflake
    if not snowflake.configured() or _snowflake_cached_down():
        return sqlite
    with _lock:  # one thread probes at a time, so a dead Snowflake is tried once, not once per request
        if _snowflake_cached_down():
            return sqlite
        try:
            snowflake.probe()
            return snowflake
        except StoreUnavailable as e:
            reason = str(e)
    mark_down(reason)
    return sqlite


def name() -> str:
    return backend().NAME


def _call(op: str, *args: Any, **kwargs: Any) -> Any:
    b = backend()
    try:
        return getattr(b, op)(*args, **kwargs)
    except StoreUnavailable as e:
        if b is snowflake and mode() == "auto":
            mark_down(str(e))
            return getattr(sqlite, op)(*args, **kwargs)
        raise


def live_trades_total_usd() -> float:
    """Live USD for the cumulative cap. Counts SQLite too, so trades made during an outage still count."""
    total = sqlite.live_trades_total_usd() if mode() != "snowflake" else 0.0
    b = backend()
    if b is snowflake:
        try:
            total += snowflake.live_trades_total_usd()
        except StoreUnavailable as e:
            if mode() != "auto":
                raise
            mark_down(str(e))
    return total


def __getattr__(op: str) -> Callable[..., Any]:
    if op in OPS:
        def dispatch(*args: Any, **kwargs: Any) -> Any:
            return _call(op, *args, **kwargs)
        dispatch.__name__ = op
        return dispatch
    raise AttributeError(op)
