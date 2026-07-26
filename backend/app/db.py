"""Thin async SQLite layer (single shared connection, serialized writes)."""
import asyncio
import json
from typing import Any, Optional

import aiosqlite

from .config import settings

_conn: Optional[aiosqlite.Connection] = None
_lock = asyncio.Lock()


async def connect() -> None:
    global _conn
    _conn = await aiosqlite.connect(settings.db_path)
    _conn.row_factory = aiosqlite.Row
    await _conn.execute("PRAGMA journal_mode=WAL;")
    await _conn.execute("PRAGMA foreign_keys=ON;")
    await _conn.commit()
    await _migrate()


async def _migrate() -> None:
    """Additive, idempotent migrations, so an existing database picks up new
    columns without being recreated. schema.sql uses CREATE TABLE IF NOT
    EXISTS, which silently does nothing once a table is already there."""
    cur = await _conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='otp'"
    )
    if not await cur.fetchone():
        return                      # fresh database; schema.sql will create it
    cur = await _conn.execute("PRAGMA table_info(otp)")
    cols = {r[1] for r in await cur.fetchall()}
    if "code" not in cols:
        # Plaintext of a *pending* code, so the owner can re-read it while the
        # delivery is outstanding. Cleared the moment the code stops being
        # usable, so a spent code leaves nothing to steal.
        await _conn.execute("ALTER TABLE otp ADD COLUMN code TEXT")
        await _conn.commit()


async def close() -> None:
    if _conn:
        await _conn.close()


async def execute(sql: str, params: tuple = ()) -> int:
    async with _lock:
        cur = await _conn.execute(sql, params)
        await _conn.commit()
        return cur.lastrowid


async def fetchone(sql: str, params: tuple = ()) -> Optional[dict]:
    async with _lock:
        cur = await _conn.execute(sql, params)
        row = await cur.fetchone()
        return dict(row) if row else None


async def fetchall(sql: str, params: tuple = ()) -> list[dict]:
    async with _lock:
        cur = await _conn.execute(sql, params)
        rows = await cur.fetchall()
        return [dict(r) for r in rows]


# --- convenience helpers ---
async def log_event(type_: str, state: str = None, detail: Any = None) -> int:
    if detail is not None and not isinstance(detail, str):
        detail = json.dumps(detail)
    return await execute(
        "INSERT INTO events(type,state,detail) VALUES (?,?,?)",
        (type_, state, detail),
    )


async def log_system(message: str, level: str = "info", source: str = "backend") -> None:
    await execute(
        "INSERT INTO system_logs(level,source,message) VALUES (?,?,?)",
        (level, source, message),
    )


async def get_setting(key: str, default: str = None) -> Optional[str]:
    row = await fetchone("SELECT value FROM settings WHERE key=?", (key,))
    return row["value"] if row and row["value"] != "" else default


async def set_setting(key: str, value: str) -> None:
    await execute(
        "INSERT INTO settings(key,value) VALUES (?,?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, str(value)),
    )
