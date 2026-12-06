"""Paths and configuration shared by the pipeline."""

from __future__ import annotations

import datetime as dt
import os
import tomllib
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
CONFIG = tomllib.loads((ROOT / "config.toml").read_text())
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
REF_DIR = DATA_DIR / "reference"
DB_PATH = Path(os.environ.get("IOC_DB", DATA_DIR / "ioc2026.sqlite"))
SITE_DATA = ROOT / "site" / "data"

EV = CONFIG["event"]
TZ = ZoneInfo(EV["timezone"])
STATES: list[str] = CONFIG["regions"]["states"]


def d(s: str) -> dt.date:
    return dt.date.fromisoformat(s)


WINDOW_START = d(EV["window_start"])
WINDOW_END = d(EV["window_end"])
CONGRESS_START = d(EV["congress_start"])
CONGRESS_END = d(EV["congress_end"])


def today_local() -> dt.date:
    return dt.datetime.now(TZ).date()


def daterange(a: dt.date, b: dt.date):
    cur = a
    while cur <= b:
        yield cur
        cur += dt.timedelta(days=1)


def window_dates(until_today: bool = True) -> list[dt.date]:
    end = min(WINDOW_END, today_local()) if until_today else WINDOW_END
    return list(daterange(WINDOW_START, end))
