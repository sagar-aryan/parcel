"""FastAPI entrypoint: wires DB, MQTT bridge, state machine, and REST API."""
import asyncio
import logging
from contextlib import asynccontextmanager

from dotenv import load_dotenv

load_dotenv()  # read backend/.env before config is imported anywhere meaningful

from fastapi import Depends, FastAPI, HTTPException  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.security import OAuth2PasswordRequestForm  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from . import db  # noqa: E402
from . import otp_service as otp  # noqa: E402
from .config import settings  # noqa: E402
from .mqtt_bridge import MqttBridge  # noqa: E402
from .security import create_token, require_owner, verify_password  # noqa: E402
from .state_machine import StateMachine  # noqa: E402

logging.basicConfig(level=logging.INFO)

bridge: MqttBridge | None = None
sm: StateMachine | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global bridge, sm
    await db.connect()
    loop = asyncio.get_running_loop()
    bridge = MqttBridge(loop)
    sm = StateMachine(publish=bridge.publish)
    bridge.attach(sm)
    bridge.start()
    await sm.initialize()
    await db.log_system("backend started")
    yield
    if bridge:
        bridge.stop()
    await db.close()


app = FastAPI(title="Smart Parcel Locker API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"],
    allow_headers=["*"], allow_credentials=False,
)


# ---------- schemas ----------
class OtpCreate(BaseModel):
    code: str | None = None
    courier: str | None = None
    label: str | None = None
    ttl_min: int | None = None


class OtpVerify(BaseModel):
    code: str


class Origin(BaseModel):
    lat: float | None = None
    lng: float | None = None


class SettingUpdate(BaseModel):
    key: str
    value: str


# ---------- public ----------
@app.get("/health")
async def health():
    return {"ok": True, "state": sm.state.value if sm else "BOOT",
            "mqtt": bool(bridge and bridge.connected)}


@app.post("/api/auth/login")
async def login(form: OAuth2PasswordRequestForm = Depends()):
    if form.username != settings.owner_user or not verify_password(
        form.password, settings.owner_pass_hash
    ):
        raise HTTPException(status_code=401, detail="bad credentials")
    return {"access_token": create_token(form.username), "token_type": "bearer"}


@app.get("/api/state")
async def get_state():
    return {"state": sm.state.value}


@app.post("/api/otp/verify")
async def otp_verify(body: OtpVerify):
    """Delivery-agent OTP submission (from dashboard). Triggers unlock on match."""
    ok, msg = await sm.submit_otp(body.code, source="dashboard")
    if not ok:
        code = 423 if msg == "locked_out" else 401 if msg == "invalid" else 409
        raise HTTPException(status_code=code, detail=msg)
    return {"ok": True, "state": sm.state.value}


# ---------- owner-protected ----------
@app.post("/api/otp")
async def otp_create(body: OtpCreate, _=Depends(require_owner)):
    res = await otp.create_otp(body.code, body.courier, body.label, body.ttl_min)
    return res


@app.get("/api/otp")
async def otp_list(_=Depends(require_owner)):
    return await otp.list_otps()


@app.post("/api/otp/{otp_id}/cancel")
async def otp_cancel(otp_id: int, _=Depends(require_owner)):
    await otp.cancel_otp(otp_id)
    return {"ok": True}


@app.post("/api/unlock")
async def owner_unlock(_=Depends(require_owner)):
    ok, msg = await sm.owner_unlock()
    if not ok:
        raise HTTPException(status_code=409, detail=msg)
    return {"ok": True, "state": sm.state.value}


@app.post("/api/alarm/clear")
async def alarm_clear(_=Depends(require_owner)):
    ok = await sm.clear_alarm()
    return {"ok": ok, "state": sm.state.value}


@app.get("/api/events")
async def events(limit: int = 50, _=Depends(require_owner)):
    return await db.fetchall(
        "SELECT * FROM events ORDER BY id DESC LIMIT ?", (limit,)
    )


@app.get("/api/gps")
async def gps(limit: int = 50, _=Depends(require_owner)):
    return await db.fetchall(
        "SELECT * FROM gps ORDER BY id DESC LIMIT ?", (limit,)
    )


@app.get("/api/photos")
async def photos(limit: int = 60, _=Depends(require_owner)):
    return await db.fetchall(
        "SELECT id,event_id,path,bytes,camera,taken_at,uploaded "
        "FROM photos ORDER BY id DESC LIMIT ?", (limit,)
    )


@app.get("/api/settings")
async def settings_get(_=Depends(require_owner)):
    return await db.fetchall("SELECT key,value FROM settings")


@app.put("/api/settings")
async def settings_put(body: SettingUpdate, _=Depends(require_owner)):
    await db.set_setting(body.key, body.value)
    return {"ok": True}


@app.post("/api/gps/origin")
async def gps_origin(body: Origin, _=Depends(require_owner)):
    """Set the geofence origin. Uses provided lat/lng, else the latest fix."""
    lat, lng = body.lat, body.lng
    if lat is None or lng is None:
        last = await db.fetchone("SELECT lat,lng FROM gps ORDER BY id DESC LIMIT 1")
        if not last:
            raise HTTPException(status_code=400, detail="no gps fix available")
        lat, lng = last["lat"], last["lng"]
    await db.set_setting("gps_origin_lat", lat)
    await db.set_setting("gps_origin_lng", lng)
    return {"ok": True, "origin": {"lat": lat, "lng": lng}}
