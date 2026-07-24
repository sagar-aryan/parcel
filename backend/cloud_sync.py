#!/usr/bin/env python3
"""Cloud sync worker — bridges the local Pi to Supabase.

Runs as its own service, decoupled from the core so a cloud outage never
affects local operation (local-first). Two directions:

  UP   : mirror events/gps/photos/otp/settings/device_state -> Supabase
         (via PostgREST with the SECRET key, which bypasses RLS)
  DOWN : poll the `commands` table for dashboard intents, execute them
         against the local FastAPI, and write back the result.

Reads config from backend/.env (JWT_SECRET, DB_PATH) and cloud_sync/.env
(SUPABASE_URL, SUPABASE_SECRET, API_BASE).
"""
import datetime as dt
import json
import os
import sqlite3
import time

import httpx
import jwt
from dotenv import load_dotenv

load_dotenv("/home/aryan/parcel/backend/.env")
load_dotenv("/home/aryan/parcel/cloud_sync/.env", override=True)

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SECRET       = os.environ["SUPABASE_SECRET"]
API_BASE     = os.getenv("API_BASE", "http://127.0.0.1:8000")
JWT_SECRET   = os.environ["JWT_SECRET"]
DB_PATH      = os.getenv("DB_PATH", "/home/aryan/parcel/data/locker.db")
STATE_FILE   = "/home/aryan/parcel/data/cloud_sync_state.json"

REST = f"{SUPABASE_URL}/rest/v1"
STORAGE = f"{SUPABASE_URL}/storage/v1"
PHOTO_BUCKET = "parcel-photos"
H = {"apikey": SECRET, "Authorization": f"Bearer {SECRET}", "Content-Type": "application/json"}
# ---------------- Supabase REST helpers ----------------
client = httpx.Client()

# ---------------- local db (read-only) ----------------
def db() -> sqlite3.Connection:
    c = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    c.row_factory = sqlite3.Row
    return c


def load_state() -> dict:
    try:
        with open(STATE_FILE) as f:
            return json.load(f)
    except Exception:
        return {"events": 0, "gps": 0, "photos": 0}


def save_state(s: dict) -> None:
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(s, f)
    os.replace(tmp, STATE_FILE)


def to_ts(s):
    """SQLite 'YYYY-MM-DD HH:MM:SS' (UTC) -> ISO with tz for Postgres."""
    if not s:
        return None
    return s.replace(" ", "T") + "+00:00" if "T" not in s else s


def as_json(v):
    if v is None:
        return None
    try:
        return json.loads(v)
    except Exception:
        return {"text": v}


# ---------------- Supabase REST helpers ----------------
def upsert(table: str, rows: list[dict]):
    if not rows:
        return
    r = client.post(
        f"{REST}/{table}",
        headers={**H, "Prefer": "resolution=merge-duplicates,return=minimal"},
        json=rows, timeout=20,
    )
    if r.status_code >= 300:
        print(f"[up] {table} err {r.status_code}: {r.text[:200]}", flush=True)


def upload_photo(photo_id: int, local_path: str) -> bool:
    """Push one JPEG to the private `parcel-photos` bucket, keyed by its id.
    Uses the SECRET key (bypasses Storage RLS). Idempotent via x-upsert."""
    try:
        with open(local_path, "rb") as f:
            data = f.read()
    except Exception as e:
        print(f"[storage] read {local_path} failed: {e}", flush=True)
        return False
    if not data:
        return False
    r = client.post(
        f"{STORAGE}/object/{PHOTO_BUCKET}/{photo_id}.jpg",
        headers={"apikey": SECRET, "Authorization": f"Bearer {SECRET}",
                 "Content-Type": "image/jpeg", "x-upsert": "true"},
        content=data, timeout=30,
    )
    if r.status_code >= 300:
        print(f"[storage] photo {photo_id} err {r.status_code}: {r.text[:150]}", flush=True)
        return False
    return True


# ---------------- UP: push mirrors ----------------
_last_health = {"state": None, "mqtt": None}


def push_device_state():
    """Push device_state ONLY when it changes, so a state transition
    (READY -> UNLOCKING -> ...) lands in the cloud immediately and Realtime
    paints it on the dashboard within a fraction of a second."""
    try:
        h = client.get(f"{API_BASE}/health", timeout=5).json()
    except Exception as e:
        print("health err", e, flush=True)
        return
    s, m = h.get("state"), bool(h.get("mqtt"))
    if (s, m) == (_last_health["state"], _last_health["mqtt"]):
        return
    upsert("device_state", [{
        "id": 1, "state": s, "mqtt": m,
        "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }])
    _last_health["state"], _last_health["mqtt"] = s, m


def push_incremental(st: dict):
    """New events/gps/photos rows since the last cursor. Reads local SQLite only;
    hits Supabase solely when there is actually something new."""
    con = db()
    try:
        rows = con.execute(
            "SELECT * FROM events WHERE id > ? ORDER BY id LIMIT 500", (st["events"],)
        ).fetchall()
        if rows:
            upsert("events", [{
                "id": r["id"], "type": r["type"], "state": r["state"],
                "detail": as_json(r["detail"]), "created_at": to_ts(r["created_at"]),
            } for r in rows])
            st["events"] = rows[-1]["id"]

        rows = con.execute(
            "SELECT * FROM gps WHERE id > ? ORDER BY id LIMIT 500", (st["gps"],)
        ).fetchall()
        if rows:
            upsert("gps", [{
                "id": r["id"], "lat": r["lat"], "lng": r["lng"],
                "accuracy": r["accuracy"], "moved": bool(r["moved"]),
                "recorded_at": to_ts(r["recorded_at"]),
            } for r in rows])
            st["gps"] = rows[-1]["id"]

        # Photos: upload the JPEG bytes to private Storage BEFORE mirroring the row,
        # so `uploaded` is only ever true once the image is actually retrievable. A
        # real photo whose upload fails stops the cursor there, so it retries next
        # loop (never silently lost). "pending" rows (bytes=0) carry no file.
        # Small batch: each row is a network upload, so keep the loop responsive
        # to dashboard commands even while backfilling a large photo history.
        rows = con.execute(
            "SELECT * FROM photos WHERE id > ? ORDER BY id LIMIT 25", (st["photos"],)
        ).fetchall()
        if rows:
            out, last_ok = [], st["photos"]
            for r in rows:
                uploaded = False
                if r["bytes"] and r["bytes"] > 0 and os.path.exists(r["path"]):
                    uploaded = upload_photo(r["id"], r["path"])
                    if not uploaded:
                        break  # transient — leave cursor, retry this row next loop
                out.append({
                    "id": r["id"], "event_id": r["event_id"], "path": r["path"],
                    "bytes": r["bytes"], "camera": r["camera"],
                    "taken_at": to_ts(r["taken_at"]), "uploaded": uploaded,
                })
                last_ok = r["id"]
            if out:
                upsert("photos", out)
                st["photos"] = last_ok

        save_state(st)
    finally:
        con.close()


def push_small():
    """Full upsert of the small tables (otp status + settings)."""
    con = db()
    try:
        otp = con.execute("SELECT * FROM otp").fetchall()
        upsert("otp", [{
            "id": r["id"], "courier": r["courier"], "label": r["label"],
            "status": r["status"], "attempts": r["attempts"],
            "created_at": to_ts(r["created_at"]), "expires_at": to_ts(r["expires_at"]),
            "consumed_at": to_ts(r["consumed_at"]),
        } for r in otp])
        settings = con.execute("SELECT key,value FROM settings").fetchall()
        upsert("settings", [{"key": r["key"], "value": r["value"]} for r in settings])
    finally:
        con.close()


# ---------------- DOWN: execute commands ----------------
def owner_token() -> str:
    now = dt.datetime.now(dt.timezone.utc)
    return jwt.encode(
        {"sub": "cloud-sync", "iat": now, "exp": now + dt.timedelta(minutes=10)},
        JWT_SECRET, algorithm="HS256",
    )


def call_api(method: str, path: str, body: dict | None = None) -> dict:
    hdr = {"Authorization": f"Bearer {owner_token()}"}
    r = client.request(method, f"{API_BASE}{path}", headers=hdr, json=body, timeout=15)
    r.raise_for_status()
    return r.json() if r.content else {"ok": True}


def execute(cmd: dict) -> dict:
    t = cmd["type"]
    p = cmd.get("payload") or {}
    if t == "create_otp":
        return call_api("POST", "/api/otp", p)
    if t == "verify_otp":
        return call_api("POST", "/api/otp/verify", {"code": p.get("code")})
    if t == "unlock":
        return call_api("POST", "/api/unlock")
    if t == "clear_alarm":
        return call_api("POST", "/api/alarm/clear")
    if t == "cancel_otp":
        return call_api("POST", f"/api/otp/{int(p['id'])}/cancel")
    if t == "set_setting":
        return call_api("PUT", "/api/settings", {"key": p["key"], "value": p["value"]})
    if t == "set_origin":
        return call_api("POST", "/api/gps/origin", {"lat": p.get("lat"), "lng": p.get("lng")})
    raise ValueError(f"unknown command type: {t}")


def poll_commands():
    r = client.get(
        f"{REST}/commands?status=eq.pending&order=created_at.asc&select=*",
        headers=H, timeout=15,
    )
    if r.status_code >= 300:
        print(f"[down] poll err {r.status_code}: {r.text[:200]}", flush=True)
        return
    for cmd in r.json():
        status, result = "done", {}
        try:
            result = execute(cmd)
        except httpx.HTTPStatusError as e:
            status = "error"
            try:
                result = {"error": e.response.json().get("detail", str(e))}
            except Exception:
                result = {"error": str(e)}
        except Exception as e:
            status, result = "error", {"error": str(e)}
        client.patch(
            f"{REST}/commands?id=eq.{cmd['id']}",
            headers={**H, "Prefer": "return=minimal"},
            json={"status": status, "result": result,
                  "processed_at": dt.datetime.now(dt.timezone.utc).isoformat()},
            timeout=15,
        )
        print(f"[cmd] {cmd['type']} -> {status}", flush=True)


def main():
    print("cloud_sync starting", flush=True)
    st = load_state()
    i = 0
    while True:
        # Fast loop (0.5s): pick up dashboard commands quickly and push state +
        # new rows the moment they appear, so the (Realtime) dashboard feels live.
        try:
            poll_commands()
        except Exception as e:
            print("poll_commands error:", e, flush=True)
        try:
            push_device_state()
        except Exception as e:
            print("device_state error:", e, flush=True)
        try:
            push_incremental(st)
        except Exception as e:
            print("incremental error:", e, flush=True)
        if i % 8 == 0:            # otp/settings full sync every ~4s
            try:
                push_small()
            except Exception as e:
                print("small error:", e, flush=True)
        i += 1
        time.sleep(0.5)


if __name__ == "__main__":
    main()
