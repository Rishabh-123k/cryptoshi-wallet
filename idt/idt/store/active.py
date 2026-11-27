"""The store the engine uses: Postgres or Snowflake when reachable, SQLite otherwise.

IDT_STORE=auto (default) tries, in order, Postgres (when DATABASE_URL is set), then Snowflake (when
SNOWFLAKE_ACCOUNT/USER are set), then SQLite. Each remote is probed once with a short timeout; a failure is
cached for STORE_RETRY_SECONDS (10 minutes) and every call in that time skips it. IDT_STORE=postgres,
IDT_STORE=snowflake or IDT_STORE=sqlite pins one backend; a pinned remote that can't be reached raises
StoreUnavailable, which the API maps to 503.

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
from idt.store import postgres, snowflake, sqlite
from idt.store.common import CortexUnavailable, StoreUnavailable, new_id, snapshot_text  # noqa: F401

log = logging.getLogger(__name__)

OPS = (
    "ensure_schema", "insert_snapshots", "latest_live_run", "load_snapshot", "latest_snapshots", "insert_shift_event",
    "set_xsearch_status", "insert_xsearch_run", "upsert_posts", "link_event_posts", "delete_backfill",
    "count_backfill", "event_post_sentiment", "embed_pending", "insert_trade", "update_trade", "set_view_outcome",
    "snapshot_meta", "journal", "shift_event_exists", "latest_event", "event_top_posts", "list_shift_rows",
    "shift_event", "event_links", "xsearch_runs", "search_events", "search_posts", "complete",
)
MODES = ("auto", "postgres", "snowflake", "sqlite")


def _remotes() -> tuple[ModuleType, ...]:
    """Remote backends in auto-mode priority order (looked up at call time so tests can patch them)."""
    return (postgres, snowflake)


_lock = threading.Lock()
_down: dict[str, tuple[float, str]] = {}  # backend name -> (monotonic time it may be retried, reason)


def mode() -> str:
    m = (config.IDT_STORE or "auto").lower()
    return m if m in MODES else "auto"


def mark_down(reason: str, backend: str = "snowflake") -> None:
    with _lock:
        until, _ = _down.get(backend, (0.0, ""))
        if time.monotonic() >= until:
            log.warning("%s unavailable, skipping it for %.0fs: %s", backend.capitalize(), config.STORE_RETRY_SECONDS,
                        reason)
        _down[backend] = (time.monotonic() + config.STORE_RETRY_SECONDS, reason)


def reset() -> None:
    """Forget cached failures (tests, or after fixing credentials)."""
    with _lock:
        _down.clear()


def _cached_down(backend: str) -> bool:
    return time.monotonic() < _down.get(backend, (0.0, ""))[0]


def _down_reason(backend: str) -> str | None:
    return _down[backend][1] if _cached_down(backend) else None


def status() -> dict:
    return {"mode": mode(), "store": name(), "postgres_down_reason": _down_reason("postgres"),
            "snowflake_down_reason": _down_reason("snowflake")}


def backend(skip: frozenset[str] = frozenset()) -> ModuleType:
    m = mode()
    if m == "sqlite":
        return sqlite
    if m == "postgres":
        return postgres
    if m == "snowflake":
        return snowflake
    for remote in _remotes():
        if remote.NAME in skip or not remote.configured() or _cached_down(remote.NAME):
            continue
        with _lock:  # one thread probes at a time, so a dead remote is tried once, not once per request
            if _cached_down(remote.NAME):
                continue
            try:
                remote.probe()
                return remote
            except StoreUnavailable as e:
                reason = str(e)
        mark_down(reason, remote.NAME)
    return sqlite


def name() -> str:
    return backend().NAME


def _call(op: str, *args: Any, **kwargs: Any) -> Any:
    tried: set[str] = set()
    while True:
        b = backend(frozenset(tried))
        try:
            return getattr(b, op)(*args, **kwargs)
        except StoreUnavailable as e:
            if b is sqlite or mode() != "auto":
                raise
            mark_down(str(e), b.NAME)
            tried.add(b.NAME)  # next: the following remote, or SQLite


def live_trades_total_usd() -> float:
    """Live USD for the cumulative cap. Counts SQLite too, so trades made during an outage still count."""
    m = mode()
    total = sqlite.live_trades_total_usd() if m in ("auto", "sqlite") else 0.0
    tried: set[str] = set()
    while (b := backend(frozenset(tried))) is not sqlite:
        try:
            return total + b.live_trades_total_usd()
        except StoreUnavailable as e:
            if m != "auto":
                raise
            mark_down(str(e), b.NAME)
            tried.add(b.NAME)
    return total


def __getattr__(op: str) -> Callable[..., Any]:
    if op in OPS:
        def dispatch(*args: Any, **kwargs: Any) -> Any:
            return _call(op, *args, **kwargs)
        dispatch.__name__ = op
        return dispatch
    raise AttributeError(op)
