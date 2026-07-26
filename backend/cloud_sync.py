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


def col(row, name):
    """Read a column that may not exist yet on an un-migrated database."""
    try:
        return row[name]
    except (IndexError, KeyError):
        return None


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


def upload_photo(photo_id: int, local_path: str) -> str:
    """Push one JPEG to the private `parcel-photos` bucket, keyed by its id.
    Uses the SECRET key (bypasses Storage RLS). Idempotent via x-upsert.

    Returns 'ok' | 'skip' | 'retry'. The distinction matters: the caller stops
    at the first 'retry' so nothing is lost to a network blip, so a permanent
    problem must NOT be reported as retryable or the cursor wedges forever on
    the same row. A zero-byte file (a capture that failed after its row was
    written) is the common case and is skipped for good."""
    try:
        with open(local_path, "rb") as f:
            data = f.read()
    except Exception as e:
        print(f"[storage] photo {photo_id} unreadable, skipping: {e}", flush=True)
        return "skip"
    if not data:
        print(f"[storage] photo {photo_id} is zero bytes on disk, skipping", flush=True)
        return "skip"
    try:
        r = client.post(
            f"{STORAGE}/object/{PHOTO_BUCKET}/{photo_id}.jpg",
            headers={"apikey": SECRET, "Authorization": f"Bearer {SECRET}",
                     "Content-Type": "image/jpeg", "x-upsert": "true"},
            content=data, timeout=30,
        )
    except Exception as e:
        print(f"[storage] photo {photo_id} network error: {e}", flush=True)
        return "retry"
    if r.status_code < 300:
        return "ok"
    # 4xx (bad mime, too large, ...) will fail identically next time.
    if 400 <= r.status_code < 500 and r.status_code not in (408, 429):
        print(f"[storage] photo {photo_id} rejected {r.status_code}: {r.text[:120]}", flush=True)
        return "skip"
    print(f"[storage] photo {photo_id} err {r.status_code}, will retry", flush=True)
    return "retry"


# ---------------- TURN credentials (live camera relay) ----------------
# WebRTC media is UDP; the Cloudflare tunnel only carries TCP/HTTP, so a viewer
# outside the locker's LAN needs a TURN relay. We mint short-lived credentials
# here (the API token stays on the Pi) and publish only the resulting ICE server
# list to Supabase for the dashboard.
# Two supported shapes:
#   TURN_ICE_SERVERS - a static JSON list, e.g. the ExpressTURN free plan, whose
#                      username/password do not rotate. Published as-is.
#   CF_TURN_*        - Cloudflare Realtime, whose credentials are short-lived
#                      and must be minted (and re-minted) via their API.
TURN_ICE_SERVERS = os.getenv("TURN_ICE_SERVERS", "").strip()
CF_TURN_KEY_ID = os.getenv("CF_TURN_KEY_ID", "")
CF_TURN_API_TOKEN = os.getenv("CF_TURN_API_TOKEN", "")
TURN_TTL_S = 86400          # credential lifetime requested from Cloudflare
_turn_next_refresh = 0.0


def _publish_turn(servers: list, expires_at: str | None = None) -> None:
    upsert("turn_credentials", [{
        "id": 1, "ice_servers": servers, "expires_at": expires_at,
        "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }])


def refresh_turn() -> None:
    """Keep the dashboard's ICE server list current. Best-effort."""
    global _turn_next_refresh
    if time.time() < _turn_next_refresh:
        return
    # Retry in 10 min if this attempt fails, rather than hammering the API.
    _turn_next_refresh = time.time() + 600

    if TURN_ICE_SERVERS:
        try:
            servers = json.loads(TURN_ICE_SERVERS)
            if isinstance(servers, dict):
                servers = [servers]
            _publish_turn(servers)
            _turn_next_refresh = time.time() + 3600
            print("[turn] static ICE servers published", flush=True)
        except Exception as e:
            print(f"[turn] bad TURN_ICE_SERVERS: {e}", flush=True)
        return

    if not (CF_TURN_KEY_ID and CF_TURN_API_TOKEN):
        return

    try:
        r = client.post(
            f"https://rtc.live.cloudflare.com/v1/turn/keys/{CF_TURN_KEY_ID}"
            f"/credentials/generate-ice-servers",
            headers={"Authorization": f"Bearer {CF_TURN_API_TOKEN}",
                     "Content-Type": "application/json"},
            json={"ttl": TURN_TTL_S}, timeout=20,
        )
        if r.status_code >= 300:
            print(f"[turn] mint failed {r.status_code}: {r.text[:160]}", flush=True)
            return
        ice = r.json().get("iceServers")
        if not ice:
            print(f"[turn] unexpected response: {r.text[:160]}", flush=True)
            return
        servers = ice if isinstance(ice, list) else [ice]
        expires = dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=TURN_TTL_S)
        _publish_turn(servers, expires.isoformat())
        # Refresh at half the TTL so a credential is never close to expiring.
        _turn_next_refresh = time.time() + TURN_TTL_S / 2
        print("[turn] credentials refreshed", flush=True)
    except Exception as e:
        print(f"[turn] error: {e}", flush=True)


# ---------------- Web Push (alarm alerts) ----------------
# The Pi is the push sender: no third-party service and no Edge Function to
# deploy. Subscriptions are written by the dashboard into `push_subscriptions`;
# we read them with the SECRET key and deliver a VAPID-signed message.
VAPID_PRIVATE = os.getenv("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:owner@parcel.local")
PUSH_MAX_AGE_S = 900  # don't replay stale alarms after the Pi has been offline


def _push_targets() -> list[dict]:
    r = client.get(f"{REST}/push_subscriptions?select=*", headers=H, timeout=15)
    return r.json() if r.status_code < 300 else []


def notify_alarms(rows, st: dict) -> None:
    """Send a Web Push for each new `alarm` event. Best-effort: any failure is
    logged and swallowed so cloud sync itself is never disrupted."""
    if not VAPID_PRIVATE:
        return
    last = st.get("push", 0)
    alarms = [r for r in rows if r["type"] == "alarm" and r["id"] > last]
    if not alarms:
        return
    st["push"] = rows[-1]["id"]

    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        print("[push] pywebpush not installed — skipping", flush=True)
        return

    now = dt.datetime.now(dt.timezone.utc)
    for a in alarms:
        # Skip alarms that are already old (e.g. a backlog being replayed).
        try:
            ts = dt.datetime.fromisoformat(to_ts(a["created_at"]))
            if (now - ts).total_seconds() > PUSH_MAX_AGE_S:
                continue
        except Exception:
            pass

        detail = as_json(a["detail"]) or {}
        reason = detail.get("reason") or "alarm"
        payload = json.dumps({
            "title": "🚨 Parcel Locker alarm",
            "body": f"{str(reason).replace('_', ' ').title()} — tap to view",
            "tag": f"alarm-{a['id']}",
            "url": "/",
        })

        for sub in _push_targets():
            try:
                webpush(
                    subscription_info={
                        "endpoint": sub["endpoint"],
                        "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
                    },
                    data=payload,
                    vapid_private_key=VAPID_PRIVATE,
                    vapid_claims={"sub": VAPID_SUBJECT},
                    timeout=10,
                )
            except WebPushException as e:
                code = getattr(e.response, "status_code", None)
                if code in (404, 410):   # subscription expired -> prune it
                    client.delete(
                        f"{REST}/push_subscriptions?endpoint=eq.{sub['endpoint']}",
                        headers=H, timeout=10,
                    )
                    print(f"[push] pruned dead subscription ({code})", flush=True)
                else:
                    print(f"[push] send failed: {e}", flush=True)
            except Exception as e:
                print(f"[push] error: {e}", flush=True)


# ---------------- UP: push mirrors ----------------
_last_health = {"state": None, "mqtt": None, "at": 0.0}
HEARTBEAT_S = 20


def push_device_state():
    """Push device_state immediately when it changes, and otherwise at least
    every HEARTBEAT_S seconds.

    The heartbeat matters as much as the change: `updated_at` is the only
    signal the dashboard has that the Pi is still alive. Pushing solely on
    change would freeze that timestamp while the locker sat idle in READY,
    making a powered-off Pi indistinguishable from a healthy one — so the
    dashboard would keep claiming "Secure" for a system that is gone."""
    try:
        h = client.get(f"{API_BASE}/health", timeout=5).json()
    except Exception as e:
        print("health err", e, flush=True)
        return
    s, m = h.get("state"), bool(h.get("mqtt"))
    changed = (s, m) != (_last_health["state"], _last_health["mqtt"])
    if not changed and (time.time() - _last_health["at"]) < HEARTBEAT_S:
        return
    upsert("device_state", [{
        "id": 1, "state": s, "mqtt": m,
        "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }])
    _last_health["state"], _last_health["mqtt"] = s, m
    _last_health["at"] = time.time()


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
            notify_alarms(rows, st)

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
                    res = upload_photo(r["id"], r["path"])
                    if res == "retry":
                        break  # transient — leave cursor, retry this row next loop
                    uploaded = res == "ok"   # 'skip' advances past a dead row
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
            "code": col(r, "code"), "status": r["status"], "attempts": r["attempts"],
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
            try:
                refresh_turn()    # no-ops until it is actually due
            except Exception as e:
                print("turn error:", e, flush=True)
        i += 1
        time.sleep(0.5)


if __name__ == "__main__":
    main()
