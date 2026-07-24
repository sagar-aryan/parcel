# Smart Parcel Locker — Behaviour Spec

The single source of truth for how the locker behaves. The Raspberry Pi runs
the state machine and is authoritative; the two ESP32 nodes only sense and
actuate. Pin wiring lives in [`../connections.md`](../connections.md).

## Nodes
- **UI node** (ESP32 Dev, COM14) — keypad, AS608 fingerprint, NEO-8M GPS,
  ST7735 TFT, A3144 hall (door), status LED. Publishes events, never actuates.
- **Control node** (ESP32 Dev, COM3) — 4-ch relay (solenoid / buzzer / light /
  spare), DRV8825 stepper + 2 limit switches, MPU6050 tamper. Obeys the Pi.
- **Raspberry Pi** — FastAPI state machine, SQLite (source of truth), MQTT
  broker (TLS 8883), MediaMTX cameras (continuous stream), Supabase cloud sync (via persistent HTTP).

## Mechanism
A rotating **drum** driven by the stepper. **HOME** (limit switch on GPIO32) is
the rest / parcel-accept position; **DUMP** (limit switch on GPIO33) is the CCW
end where a delivered parcel drops into the sealed bin / accumulated parcels are
presented to the owner. The solenoid is a **spring strike**: energising CH1
releases it; it re-locks mechanically when the door is pushed shut.

## Idle (READY)
LED **red** · tamper **armed** · drum **home (32)** · driver **disabled** ·
light off · solenoid locked · buzzer off.

## Delivery flow (OTP)
1. Owner creates a one-time code on the dashboard. It is single-use, valid for
   one open→close cycle, and **expires 8 h after creation** if never used.
2. Agent types the code on the keypad (TFT echoes it). The Pi verifies:
   - **Correct** → LED **green**, tamper **disarmed**, control node pulses the
     strike for **5 s** (no buzzer on a correct code). State `WAIT_FOR_OPEN`.
   - **Wrong** → buzzer **reject** (two chirps). **4th wrong code → ALARM** +
     the keypad is locked until the owner clears the alarm from the dashboard.
3. Agent pulls the door within the pulse window. Hall reports `opened`:
   - **light on (CH3)**, photos are taken every 10 s (stream is continuous), state
     `WAIT_FOR_CLOSE`.
   - If not opened within **7 s** (5 s pulse + 2 s margin) → strike re-locks,
     the OTP is **released for re-use**, tamper re-armed, back to READY.
4. Agent closes the door. Hall reports `closed`: light off, photos
   stop, state `LOCKING`. The spring re-locked mechanically; the Pi commands the
   **deliver cycle**: drum CCW → DUMP, **hold 5 s**, CW → HOME, driver disabled.
5. Control node reports `stepper done` → OTP **consumed**, tamper **re-armed**,
   COMPLETE → READY.
6. Door left open **> 2 min** at step 3/4 → ALARM + notify.

## Owner flow (fingerprint, ≤ 2 prints)
1. Fingerprint match → LED green, tamper disarmed, strike pulsed 5 s,
   `WAIT_FOR_OPEN` (same 7 s window).
2. Door opens → light on, photos are taken (stream is always on), and the drum rotates
   **CCW → DUMP** to present the stored parcels (the control node waits an
   800 ms settle after the door is open first, for pinch safety).
3. Door closes → light off, photos stop, drum returns **CW → HOME**,
   driver disabled, tamper re-armed, READY.

## Alarm
**Triggers:** MPU tamper (while armed) · GPS > **50 m** from the dashboard-set
home · forced door (hall opens in READY with no active grant) · 4 wrong OTPs ·
stepper stall / timeout · door open > 2 min.

**Actions:** buzzer on · light on · photos taken every 10s (evidence) · owner
notified · the alarm is **persisted**, so an unacknowledged alarm survives a Pi
reboot (it boots straight back into ALARM).

**Clear:** dashboard "acknowledge" → buzzer + light off, photos stop, OTP
failure counter reset, an attempt to re-home the drum, tamper re-armed, READY.
If the stall was a genuinely dead switch, the re-home stalls again and it stays
in fault.

## Tamper detail
The MPU6050 baseline (resting orientation) is captured on the control node. It
is **armed while idle, disarmed during any authorised access and the tray
motion**, and **re-armed once the drum reports home** — recapturing the baseline
each time it re-arms, so normal settling during a delivery can't false-trigger.

## Stepper safety
Motion is slow (~1.6k steps/s at 1/32 microstep) and **terminated by the limit
switches** (hardware interrupt + a redundant poll). A **generous step-count
cap** aborts a move that never reaches its switch (dead/disconnected switch or a
jam) and reports `stall`, which the Pi turns into an alarm — protection an
interrupt alone can't give, since a dead switch never fires. On boot the control
node homes the drum so its position is always known.

## MQTT topics
| Direction | Topic | Payload |
|-----------|-------|---------|
| UI → Pi | `parcel/ui/evt/{keypad,fingerprint,gps,hall}` | event data |
| Pi → control | `parcel/control/cmd/solenoid` | `{action:pulse, ms}` / `{action:lock}` |
| Pi → control | `parcel/control/cmd/stepper` | `{action: deliver_cycle\|owner_present\|return_home\|home}` |
| Pi → control | `parcel/control/cmd/{buzzer,light,tamper}` | `{action: on/off/chirp/reject}`, `{action: arm/disarm}` |
| control → Pi | `parcel/control/evt/{ack,tamper,stepper}` | result / event |
| both → Pi | `parcel/system/heartbeat/{ui,control}` | `{up:true}` |
| Pi → all | `parcel/system/state` | `{state}` |

## Tunable settings (SQLite `settings`, editable from the dashboard)
`unlock_open_timeout_s=7` · `solenoid_pulse_ms=5000` · `door_open_timeout_s=120`
· `stepper_timeout_s=180` · `photo_interval_s=10` · `gps_geofence_radius_m=50` ·
`storage_cap_gb=20`. OTP: `OTP_MAX_ATTEMPTS=4`, `OTP_DEFAULT_TTL_MIN=480` (.env).

## Cameras
Two USB webcams (`/dev/video0`, `/dev/video2`), MJPG 1280×720 transcoded to
H264 **on demand** by MediaMTX (only while a viewer is connected), served over
WebRTC at `cam.fuckinghell.xyz/cam0|cam1`. The Pi keeps `stream_active` enabled 
constantly so the dashboard can always view the live feed in real-time.

## Cloud Sync
Supabase cloud sync is handled by a background Python worker running an event loop. 
It utilizes a **persistent `httpx.Client()` HTTP connection pool** to communicate with 
the Supabase REST API, eliminating connection handshakes and providing real-time 
responsiveness to dashboard commands.
