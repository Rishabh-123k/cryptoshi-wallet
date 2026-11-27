"""Puts the project root on sys.path so `.venv/bin/pytest` works as well as `python -m pytest`."""
import sys
from pathlib import Path

ROOT = str(Path(__file__).resolve().parent.parent)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
