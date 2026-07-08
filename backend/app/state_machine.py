"""The locker state machine — the Pi is the source of truth.

Reacts to events (OTP, fingerprint, hall door sensor, tamper, GPS, timeouts)
and drives actuators via MQTT commands. All transitions are serialized behind
a single lock so hardware and API events can't interleave dangerously.
"""
import asyncio
import datetime as dt
import math
from enum import Enum

from . import camera, db
from . import otp_service as otp


class State(str, Enum):
    BOOT = "BOOT"
    INITIALIZING = "INITIALIZING"
    READY = "READY"
    WAITING_FOR_OTP = "WAITING_FOR_OTP"
    OTP_VERIFIED = "OTP_VERIFIED"
    UNLOCKING = "UNLOCKING"
    WAIT_FOR_OPEN = "WAIT_FOR_OPEN"
    WAIT_FOR_CLOSE = "WAIT_FOR_CLOSE"
    LOCKING = "LOCKING"
    COMPLETE = "COMPLETE"
    ALARM = "ALARM"
    ERROR = "ERROR"


ACCEPTING = {State.READY, State.WAITING_FOR_OTP}


class StateMachine:
    def __init__(self, publish):
        self.publish = publish            # publish(topic:str, payload:dict)
        self.state = State.BOOT
        self._lock = asyncio.Lock()
        self._active_otp_id: int | None = None
        self._actor: str | None = None    # 'otp' | 'owner'
        self._open_timer: asyncio.Task | None = None
        self._photo_task: asyncio.Task | None = None

    # ---------- state helpers ----------
    async def _set(self, s: State, detail=None):
        self.state = s
        await db.set_setting("state", s.value)
        await db.log_event("state_change", state=s.value, detail=detail)
        self.publish("parcel/system/state", {"state": s.value})
        self.publish("parcel/ui/cmd/display", {"state": s.value})

    async def initialize(self):
        await self._set(State.INITIALIZING)
        self.publish("parcel/control/cmd/lock", {"action": "close"})
        await self._set(State.READY)

    # ---------- entry events ----------
    async def submit_otp(self, code: str, source: str) -> tuple[bool, str]:
        async with self._lock:
            if self.state not in ACCEPTING:
                return False, f"busy:{self.state.value}"
            try:
                row = await otp.verify_otp(code)
            except PermissionError:
                return False, "locked_out"
            if not row:
                return False, "invalid"
            self._active_otp_id = row["id"]
            self._actor = "otp"
            await self._set(State.OTP_VERIFIED, {"otp_id": row["id"], "source": source})
            await self._begin_unlock()
            return True, "unlocked"

    async def fingerprint(self, slot: int) -> tuple[bool, str]:
        async with self._lock:
            if self.state not in ACCEPTING:
                return False, f"busy:{self.state.value}"
            self._active_otp_id = None
            self._actor = "owner"
            await self._set(State.OTP_VERIFIED, {"owner_slot": slot})
            await self._begin_unlock()
            return True, "unlocked"

    async def owner_unlock(self) -> tuple[bool, str]:
        async with self._lock:
            if self.state not in ACCEPTING:
                return False, f"busy:{self.state.value}"
            self._active_otp_id = None
            self._actor = "owner"
            await self._set(State.OTP_VERIFIED, {"owner": "remote"})
            await self._begin_unlock()
            return True, "unlocked"

    async def _begin_unlock(self):
        await self._set(State.UNLOCKING)
        self.publish("parcel/control/cmd/lock", {"action": "open"})
        self.publish("parcel/control/cmd/buzzer", {"action": "chirp"})
        await self._set(State.WAIT_FOR_OPEN)
        self._start_open_timer("open")

    # ---------- door (hall sensor) events ----------
    async def door_opened(self):
        async with self._lock:
            if self.state != State.WAIT_FOR_OPEN:
                return
            self._cancel_open_timer()
            await self._set(State.WAIT_FOR_CLOSE)
            await db.log_event("door", state=self.state.value, detail={"event": "opened"})
            self._start_photo_capture()
            self._start_open_timer("close")

    async def door_closed(self):
        async with self._lock:
            if self.state not in (State.WAIT_FOR_CLOSE, State.WAIT_FOR_OPEN):
                return
            self._cancel_open_timer()
            self._stop_photo_capture()
            await db.log_event("door", state=self.state.value, detail={"event": "closed"})
            await self._set(State.LOCKING)
            self.publish("parcel/control/cmd/lock", {"action": "close"})
            if self._actor == "otp" and self._active_otp_id:
                await otp.consume_otp(self._active_otp_id)
            await self._set(State.COMPLETE)
            self._active_otp_id = None
            self._actor = None
            await self._set(State.READY)

    # ---------- timers ----------
    def _start_open_timer(self, phase: str):
        self._cancel_open_timer()
        self._open_timer = asyncio.create_task(self._open_timeout(phase))

    def _cancel_open_timer(self):
        if self._open_timer and not self._open_timer.done():
            self._open_timer.cancel()
        self._open_timer = None

    async def _open_timeout(self, phase: str):
        try:
            if phase == "open":
                secs = int(await db.get_setting("unlock_open_timeout_s", "30"))
            else:
                secs = int(await db.get_setting("door_open_timeout_s", "120"))
            await asyncio.sleep(secs)
        except asyncio.CancelledError:
            return
        async with self._lock:
            if phase == "open" and self.state == State.WAIT_FOR_OPEN:
                # door never opened -> re-lock, free the OTP
                self.publish("parcel/control/cmd/lock", {"action": "close"})
                if self._actor == "otp" and self._active_otp_id:
                    await otp.release_otp(self._active_otp_id)
                self._active_otp_id = None
                self._actor = None
                await self._set(State.READY, {"reason": "open_timeout"})
            elif phase == "close" and self.state == State.WAIT_FOR_CLOSE:
                # door left open too long -> notify owner + alarm
                await self.notify_owner("Door left open longer than allowed")
                await self._raise_alarm("door_left_open")

    # ---------- alarms / tamper / gps ----------
    async def tamper(self, data: dict):
        async with self._lock:
            await self._raise_alarm("tamper", data)

    async def _raise_alarm(self, reason: str, data=None):
        await db.log_event("alarm", state=self.state.value,
                           detail={"reason": reason, "data": data})
        await self._set(State.ALARM, {"reason": reason})
        self.publish("parcel/control/cmd/buzzer", {"action": "on"})
        self.publish("parcel/control/cmd/light", {"action": "on"})

    async def clear_alarm(self) -> bool:
        async with self._lock:
            if self.state != State.ALARM:
                return False
            self.publish("parcel/control/cmd/buzzer", {"action": "off"})
            self.publish("parcel/control/cmd/light", {"action": "off"})
            self._stop_photo_capture()
            await self._set(State.READY, {"reason": "alarm_cleared"})
            return True

    async def gps_update(self, lat: float, lng: float, accuracy: float | None):
        moved = 0
        o_lat = await db.get_setting("gps_origin_lat")
        o_lng = await db.get_setting("gps_origin_lng")
        radius = float(await db.get_setting("gps_geofence_radius_m", "50"))
        if o_lat and o_lng:
            dist = _haversine_m(float(o_lat), float(o_lng), lat, lng)
            if dist > radius:
                moved = 1
        await db.execute(
            "INSERT INTO gps(lat,lng,accuracy,moved) VALUES (?,?,?,?)",
            (lat, lng, accuracy, moved),
        )
        if moved:
            async with self._lock:
                if self.state != State.ALARM:
                    await self._raise_alarm("gps_moved", {"lat": lat, "lng": lng})

    async def notify_owner(self, message: str):
        # Local record now; real push (Supabase/email) added with the cloud plane.
        await db.log_event("notify", state=self.state.value, detail={"message": message})
        await db.log_system(f"NOTIFY OWNER: {message}", level="warning")

    # ---------- photo capture loop ----------
    def _start_photo_capture(self):
        self._stop_photo_capture()
        self._photo_task = asyncio.create_task(self._photo_loop())

    def _stop_photo_capture(self):
        if self._photo_task and not self._photo_task.done():
            self._photo_task.cancel()
        self._photo_task = None

    async def _photo_loop(self):
        try:
            interval = int(await db.get_setting("photo_interval_s", "10"))
            ev = await db.log_event("photo", state="WAIT_FOR_CLOSE",
                                    detail={"trigger": "lid_open"})
            while True:
                await camera.capture_all(ev)
                await asyncio.sleep(interval)
        except asyncio.CancelledError:
            return


def _haversine_m(lat1, lon1, lat2, lon2) -> float:
    R = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))
