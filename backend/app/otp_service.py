"""OTP lifecycle: create, verify (single-use), consume, expire.

Codes are matched against a bcrypt hash, which is what verification always
uses. The plaintext is additionally kept while a code is still usable so the
owner can re-read a code they already handed out, and is wiped the instant the
code becomes used/expired/cancelled — a spent code leaves nothing to steal.

A verified OTP is 'reserved' by the state machine and only marked 'used' after
a full open->close cycle completes.
"""
import datetime as dt
import secrets

import bcrypt

from . import db
from .config import settings


def _hash(code: str) -> str:
    return bcrypt.hashpw(code.encode()[:72], bcrypt.gensalt()).decode()


def _verify(code: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(code.encode()[:72], hashed.encode())
    except Exception:
        return False


class BruteForceError(Exception):
    """Raised when consecutive wrong OTPs hit the configured limit."""


# in-memory brute-force counter (reset on success or when an alarm is cleared)
_fail_count = 0


def reset_failures() -> None:
    global _fail_count
    _fail_count = 0


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _iso(t: dt.datetime) -> str:
    return t.replace(microsecond=0).isoformat()


async def create_otp(code: str | None, courier: str | None,
                     label: str | None, ttl_min: int | None = None) -> dict:
    """Create an active OTP. If code is None a 6-digit code is generated.
    Returns {id, code} — 'code' is the ONLY time plaintext is exposed."""
    if not code:
        code = f"{secrets.randbelow(1_000_000):06d}"
    ttl = ttl_min if ttl_min is not None else settings.otp_default_ttl_min
    expires = _iso(_now() + dt.timedelta(minutes=ttl))
    code_hash = _hash(code)
    otp_id = await db.execute(
        "INSERT INTO otp(code_hash,code,courier,label,status,expires_at) "
        "VALUES (?,?,?,?, 'active', ?)",
        (code_hash, code, courier, label, expires),
    )
    await db.log_event("otp", detail={"action": "created", "otp_id": otp_id,
                                      "courier": courier, "label": label})
    return {"id": otp_id, "code": code, "expires_at": expires}


async def _expire_stale() -> None:
    await db.execute(
        "UPDATE otp SET status='expired', code=NULL "
        "WHERE status='active' AND expires_at IS NOT NULL AND expires_at < ?",
        (_iso(_now()),),
    )


async def verify_otp(code: str) -> dict | None:
    """Return the matching active OTP row (and mark it 'verifying'), or None on
    a wrong code. Raises BruteForceError once too many wrong codes accumulate;
    the state machine turns that into an ALARM + keypad lockout."""
    global _fail_count

    await _expire_stale()
    candidates = await db.fetchall("SELECT * FROM otp WHERE status='active'")
    for row in candidates:
        if _verify(code, row["code_hash"]):
            _fail_count = 0
            await db.execute("UPDATE otp SET status='verifying' WHERE id=?", (row["id"],))
            await db.log_event("otp", detail={"action": "verified", "otp_id": row["id"]})
            return row

    # wrong code
    _fail_count += 1
    await db.execute("UPDATE otp SET attempts=attempts+1 WHERE status='active'")
    if _fail_count >= settings.otp_max_attempts:
        _fail_count = 0
        await db.log_event("otp", detail={"action": "bruteforce_alarm"})
        raise BruteForceError()
    return None


async def consume_otp(otp_id: int) -> None:
    """Mark an OTP fully used after the open->close cycle completes."""
    await db.execute(
        "UPDATE otp SET status='used', consumed_at=?, code=NULL WHERE id=?",
        (_iso(_now()), otp_id),
    )
    await db.log_event("otp", detail={"action": "consumed", "otp_id": otp_id})


async def release_otp(otp_id: int) -> None:
    """Return a 'verifying' OTP back to 'active' (e.g. unlock aborted)."""
    await db.execute(
        "UPDATE otp SET status='active' WHERE id=? AND status='verifying'",
        (otp_id,),
    )


async def list_otps(limit: int = 50) -> list[dict]:
    rows = await db.fetchall(
        "SELECT id,code,courier,label,status,attempts,created_at,expires_at,consumed_at "
        "FROM otp ORDER BY id DESC LIMIT ?",
        (limit,),
    )
    return rows


async def cancel_otp(otp_id: int) -> None:
    await db.execute(
        "UPDATE otp SET status='cancelled', code=NULL WHERE id=?", (otp_id,)
    )
