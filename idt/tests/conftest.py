"""Puts the project root on sys.path so `.venv/bin/pytest` works as well as `python -m pytest`."""
import sys
from pathlib import Path

import pytest

ROOT = str(Path(__file__).resolve().parent.parent)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


@pytest.fixture(autouse=True)
def _isolated_store(tmp_path, monkeypatch):
    """Every test runs on a throwaway SQLite file: no test reaches Postgres, Snowflake or idt/data."""
    from idt import config
    from idt.store import active
    monkeypatch.setattr(config, "IDT_STORE", "sqlite")
    monkeypatch.setattr(config, "DATABASE_URL", "")  # never a real Postgres, even when idt/.env sets one
    monkeypatch.setattr(config, "IDT_SQLITE_PATH", str(tmp_path / "idt.sqlite"))
    active.reset()
    yield
    active.reset()
