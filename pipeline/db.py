"""SQLite helpers."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from .config import DB_PATH

SCHEMA = Path(__file__).with_name("schema.sql")


def connect(path: Path = DB_PATH) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(SCHEMA.read_text())
    _migrate(con)
    return con


# Columns added after the first release: (table, column, type)
_NEW_COLUMNS = [
    ("checklist", "group_id", "TEXT"), ("checklist", "merlin_sound", "INTEGER"),
    ("observation", "n_photo", "INTEGER"), ("observation", "n_audio", "INTEGER"),
    ("observation", "n_video", "INTEGER"), ("observation", "breeding_code", "TEXT"),
    ("observation", "exotic", "TEXT"),
    ("specialty", "sensitive", "INTEGER"),
]


def _migrate(con: sqlite3.Connection) -> None:
    for table, col, typ in _NEW_COLUMNS:
        cols = {r[1] for r in con.execute(f"PRAGMA table_info({table})")}
        if col not in cols:
            con.execute(f"ALTER TABLE {table} ADD COLUMN {col} {typ}")


def upsert(con: sqlite3.Connection, table: str, rows: list[dict]) -> int:
    if not rows:
        return 0
    cols = list(rows[0].keys())
    sql = (f"INSERT OR REPLACE INTO {table} ({','.join(cols)}) "
           f"VALUES ({','.join('?' * len(cols))})")
    con.executemany(sql, [tuple(r.get(c) for c in cols) for r in rows])
    return len(rows)


def set_meta(con: sqlite3.Connection, key: str, value) -> None:
    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)", (key, str(value)))
