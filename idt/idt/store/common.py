"""Helpers and errors shared by the Snowflake and SQLite stores."""
from __future__ import annotations

import uuid
from datetime import datetime

STAT_KEYS = ("quantiles", "buckets", "mean", "mean_assumption", "iqr", "iqr_over_median", "p_above_spot", "overround")
LIVE_TRADE_STATUSES_EXCLUDED = ("failed", "canceled", "rejected")


class StoreUnavailable(RuntimeError):
    """The backing database can't be reached (login refused, network down, trial ended)."""


class CortexUnavailable(RuntimeError):
    """In-database AI (Snowflake Cortex AI_EMBED / AI_COMPLETE) isn't available on this backend."""


def new_id() -> str:
    return uuid.uuid4().hex


def snapshot_text(d: dict, taken_at: datetime) -> str:
    """Short text rendering of a snapshot's stats, embedded for retrieval."""
    def money(v):
        return "n/a" if v is None else f"${v:,.0f}" if v >= 10_000 else f"${v:,.2f}"
    q = {round(x["q"], 2): (money(x["value"]) if x["value"] is not None else x["bound"]) for x in d["quantiles"]}
    p = d.get("p_above_spot")
    parts = [
        f"{d['asset']} {d['venue']} price ladder resolving {d['resolution_at']}, snapshot taken {taken_at.isoformat()}.",
        f"True Markets spot {money(d.get('spot_mid'))}.",
    ]
    if p:
        parts.append(f"Market-implied probability {d['asset']} finishes above spot: {p['prob']:.1%}.")
    parts.append(f"Median {q.get(0.5)}, 10th percentile {q.get(0.1)}, 90th percentile {q.get(0.9)}, "
                 f"interquartile range {money(d['iqr'])}, implied mean {money(d['mean'])}.")
    parts.append(f"Coherence correction {d['coherence_score']:.4f}.")
    return " ".join(parts)
