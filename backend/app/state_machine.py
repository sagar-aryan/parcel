"""The locker state machine — the Pi is the source of truth.

Reacts to events (OTP, fingerprint, hall door sensor, tamper, GPS, stepper
results, timeouts) and drives actuators via MQTT commands. All transitions are
serialized behind a single lock so hardware and API events can't interleave.

Actuation model (see docs/behavior.md):
  * Solenoid is a spring strike: energize CH1 for a fixed pulse (5 s) so the
    door can be pulled open; it re-locks mechanically when pushed closed.
  * Stepper drum lives on the control node: HOME (switch 32) is the rest/accept
    position, DUMP (switch 33) the CCW end. Delivery closes run a full
    deliver_cycle; owner opens present the drum, owner closes return it home.
  * Tamper (MPU) is ARMED while idle, DISARMED during any authorized access and
    the tray motion, re-ARMED once the drum reports home.
"""
import asyncio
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
        self._stepper_timer: asyncio.Task | None = None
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
        # Safe actuator state: locked, dark, drum homed.
        self.publish("parcel/control/cmd/solenoid", {"action": "lock"})
        self.publish("parcel/control/cmd/light", {"action": "off"})
        self.publish("parcel/control/cmd/buzzer", {"action": "off"})
        self.publish("parcel/control/cmd/stepper", {"action": "home"})
        await camera.stop_stream("boot")
        # An unacknowledged alarm survives a reboot.
        if await db.get_setting("alarm_active", "0") == "1":
            reason = await db.get_setting("alarm_reason", "unknown")
            await self._raise_alarm(reason, {"restored": True})
            return
        await self._arm_tamper()
        await self._set(State.READY)

    # ---------- entry events ----------
    async def submit_otp(self, code: str, source: str) -> tuple[bool, str]:
        async with self._lock:
            if self.state not in ACCEPTING:
                return False, f"busy:{self.state.value}"
            try:
                row = await otp.verify_otp(code)
            except otp.BruteForceError:
                # too many wrong tries -> alarm; keypad stays locked (ALARM
                # isn't in ACCEPTING) until the owner clears it from the dashboard
                await self._raise_alarm("otp_bruteforce", {"source": source})
                return False, "locked_out"
            if not row:
                self.publish("parcel/control/cmd/buzzer", {"action": "reject"})
                await db.log_event("otp", detail={"action": "rejected", "source": source})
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
        # Access grant -> disarm tamper, pulse the spring strike (no buzzer on a
        # correct OTP). The control node auto-releases the strike after the pulse.
        self.publish("parcel/control/cmd/tamper", {"action": "disarm"})
        ms = int(await db.get_setting("solenoid_pulse_ms", "5000"))
        self.publish("parcel/control/cmd/solenoid", {"action": "pulse", "ms": ms})
        await self._set(State.WAIT_FOR_OPEN)
        self._start_open_timer("open")

    # ---------- door (hall sensor) events ----------
    async def door_opened(self):
        async with self._lock:
            if self.state == State.WAIT_FOR_OPEN:
                self._cancel_open_timer()
                await self._set(State.WAIT_FOR_CLOSE)
                await db.log_event("door", state=self.state.value, detail={"event": "opened"})
                self.publish("parcel/control/cmd/light", {"action": "on"})
                await camera.start_stream("door_open")
                self._start_photo_capture()
                if self._actor == "owner":
                    # present the accumulated parcels (drum CCW -> DUMP); the
                    # control node waits for a settle before moving (pinch safety)
                    self.publish("parcel/control/cmd/stepper", {"action": "owner_present"})
                self._start_open_timer("close")
            elif self.state in (State.READY, State.WAITING_FOR_OTP):
                # opened with no active grant -> forced/pried entry
                await self._raise_alarm("forced_door")
            # any other state: ignore

    async def door_closed(self):
        async with self._lock:
            if self.state != State.WAIT_FOR_CLOSE:
                return
            self._cancel_open_timer()
            self._stop_photo_capture()
            await camera.stop_stream("door_closed")
            self.publish("parcel/control/cmd/light", {"action": "off"})
            await db.log_event("door", state=self.state.value, detail={"event": "closed"})
            await self._set(State.LOCKING)
            # Spring strike re-locked mechanically on push. Now run the drum and
            # wait for the control node's stepper result before finalizing.
            action = "deliver_cycle" if self._actor == "otp" else "return_home"
            self.publish("parcel/control/cmd/stepper", {"action": action})
            self._start_stepper_timer()

    async def on_stepper_result(self, result: str, data: dict | None = None):
        async with self._lock:
            action = (data or {}).get("action", "")
            if result == "stall":
                # A 'home' stall is position-establishment failing (boot / alarm
                # recovery, or the limit switches simply not being reached yet
                # during bring-up). The drum position is unknown but nothing is
                # mid-cycle, so log a fault rather than sounding the alarm. A stall
                # during an ACTIVE delivery/owner cycle IS a real mechanical fault
                # and still alarms.
                if action == "home":
                    await db.log_event("stepper", state=self.state.value,
                                       detail={"result": "stall", "action": action,
                                               "note": "home failed; drum position unknown"})
                    await db.log_system(
                        "stepper home stall — drum position unknown "
                        "(limit switch not reached)", level="warning")
                elif self.state != State.ALARM:
                    await self._raise_alarm("stepper_stall", data)
                return
            # result == "done": only finalizes a delivery/owner cycle
            if self.state != State.LOCKING:
                return
            self._cancel_stepper_timer()
            if self._actor == "otp" and self._active_otp_id:
                await otp.consume_otp(self._active_otp_id)
            await self._set(State.COMPLETE)
            self._active_otp_id = None
            self._actor = None
            await self._arm_tamper()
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
                secs = int(await db.get_setting("unlock_open_timeout_s", "7"))
            else:
                secs = int(await db.get_setting("door_open_timeout_s", "120"))
            await asyncio.sleep(secs)
        except asyncio.CancelledError:
            return
        async with self._lock:
            if phase == "open" and self.state == State.WAIT_FOR_OPEN:
                # door never opened within the pulse window -> re-lock, free the OTP
                self.publish("parcel/control/cmd/solenoid", {"action": "lock"})
                if self._actor == "otp" and self._active_otp_id:
                    await otp.release_otp(self._active_otp_id)
                self._active_otp_id = None
                self._actor = None
                await self._arm_tamper()
                await self._set(State.READY, {"reason": "open_timeout"})
            elif phase == "close" and self.state == State.WAIT_FOR_CLOSE:
                # door left open too long -> notify owner + alarm
                await self.notify_owner("Door left open longer than allowed")
                await self._raise_alarm("door_left_open")

    def _start_stepper_timer(self):
        self._cancel_stepper_timer()
        self._stepper_timer = asyncio.create_task(self._stepper_timeout())

    def _cancel_stepper_timer(self):
        if self._stepper_timer and not self._stepper_timer.done():
            self._stepper_timer.cancel()
        self._stepper_timer = None

    async def _stepper_timeout(self):
        try:
            secs = int(await db.get_setting("stepper_timeout_s", "180"))
            await asyncio.sleep(secs)
        except asyncio.CancelledError:
            return
        async with self._lock:
            if self.state == State.LOCKING:
                # no done/stall from the control node -> treat as a fault
                await self._raise_alarm("stepper_timeout")

    # ---------- alarms / tamper / gps ----------
    async def _arm_tamper(self):
        """Arm the MPU tamper watch unless it's been disabled (bench/maintenance
        mode via the `tamper_enabled` setting). Disabling sends an explicit disarm
        so the control node stops evaluating motion at all."""
        on = await db.get_setting("tamper_enabled", "1") == "1"
        self.publish("parcel/control/cmd/tamper",
                     {"action": "arm" if on else "disarm"})

    async def tamper(self, data: dict):
        if await db.get_setting("tamper_enabled", "1") != "1":
            return
        async with self._lock:
            if self.state != State.ALARM:
                await self._raise_alarm("tamper", data)

    async def _raise_alarm(self, reason: str, data=None):
        self._cancel_open_timer()
        self._cancel_stepper_timer()
        await db.set_setting("alarm_active", "1")
        await db.set_setting("alarm_reason", reason)
        await db.log_event("alarm", state=self.state.value,
                           detail={"reason": reason, "data": data})
        await self._set(State.ALARM, {"reason": reason})
        self.publish("parcel/control/cmd/buzzer", {"action": "on"})
        self.publish("parcel/control/cmd/light", {"action": "on"})
        await camera.start_stream(f"alarm:{reason}")
        self._start_photo_capture()
        await self.notify_owner(f"ALARM: {reason}")

    async def clear_alarm(self) -> bool:
        async with self._lock:
            if self.state != State.ALARM:
                return False
            self.publish("parcel/control/cmd/buzzer", {"action": "off"})
            self.publish("parcel/control/cmd/light", {"action": "off"})
            self._stop_photo_capture()
            await camera.stop_stream("alarm_cleared")
            otp.reset_failures()
            await db.set_setting("alarm_active", "0")
            # attempt to recover a known drum position + re-arm tamper
            self.publish("parcel/control/cmd/stepper", {"action": "home"})
            await self._arm_tamper()
            self._active_otp_id = None
            self._actor = None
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
        # Local record now; the cloud plane mirrors events up to the dashboard.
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
            ev = await db.log_event("photo", state=self.state.value,
                                    detail={"trigger": "capture"})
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
