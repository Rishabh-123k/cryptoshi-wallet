"""Structured (SQL) + unstructured (vector) retrieval over the stored corpus (vector ranking needs Snowflake)."""
from __future__ import annotations

from datetime import timedelta

from idt import config, sentiment_read
from idt.model.distribution import prob_above
from idt.model.sentiment import label_for
from idt.rag.parse import Query
from idt.store import active as store

MAX_EVENTS = 6
MAX_POSTS = 8


def _median(quantiles: list[dict] | None) -> float | None:
    return next((x["value"] for x in quantiles or [] if abs(x["q"] - 0.5) < 1e-9), None)


def _p(curve: list[dict] | None, level: float) -> float | None:
    if not curve:
        return None
    p = prob_above([x["strike"] for x in curve], [x["fitted"] for x in curve], level)
    return None if p.clamped else p.prob


def events(q: Query) -> list[dict]:
    """Shift events in the window, most relevant to the question first, with before/after numbers."""
    rows = store.search_events(q.text, q.assets, q.start, q.end, q.venue, MAX_EVENTS)
    out = []
    for r in rows:
        level = r["level"]
        out.append({
            "event_id": r["event_id"], "asset": r["asset"], "venue": r["venue"],
            "resolution_at": r["resolution_date"].isoformat(),
            "window_start": r["window_start"].isoformat(), "window_end": r["window_end"].isoformat(),
            "prev_snapshot_id": r["prev_snapshot_id"], "snapshot_id": r["snapshot_id"], "source": r["source"],
            "level": level, "median_before": _median(r["prev_q"]), "median_after": _median(r["now_q"]),
            "p_before": _p(r["prev_curve"], level), "p_after": _p(r["now_curve"], level),
            "wasserstein": r["wasserstein"], "reasons": r["reasons"], "xsearch_status": r["xsearch_status"],
            "similarity": r["sim"],
        })
    sent = sentiment_read.by_event([{"event_id": e["event_id"], "asset": e["asset"],
                                     "d_p_above_spot": None if e["p_before"] is None or e["p_after"] is None
                                     else e["p_after"] - e["p_before"]} for e in out])
    for e in out:
        e["sentiment"] = sent[e["event_id"]]
    return sorted(out, key=lambda e: e["window_end"])


def posts(q: Query, event_ids: list[str]) -> list[dict]:
    """Top posts by cosine similarity, restricted to posts retrieved for this asset's shifts in the window."""
    lookback = timedelta(minutes=config.XSEARCH_LOOKBACK_MINUTES)
    rows = store.search_posts(q.text, q.assets, q.start, q.end, event_ids, q.start - lookback, MAX_POSTS)
    asset = q.assets[0] if len(q.assets) == 1 else None
    return [{k: v for k, v in {**r, "posted_at": r["posted_at"].isoformat(),
                               "sentiment": label_for(r["sentiment_json"], asset) if asset else None}.items()
             if k != "sentiment_json"}
            # sim is None without embeddings (SQLite store): keep the posts, ranked in-window and newest first.
            for r in rows if r["sim"] is None or r["sim"] >= config.RAG_SIMILARITY_FLOOR]


def current_state(q: Query) -> list[dict]:
    """Latest live snapshot for the two nearest ladders per asset, for questions with no shift in range."""
    out = []
    for asset in q.assets:
        snaps = sorted(store.latest_snapshots(asset), key=lambda s: s["resolution_at"])
        if q.venue:
            snaps = [s for s in snaps if s["venue"] == q.venue]
        out += snaps[:2]
    return out
