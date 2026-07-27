# Smart Parcel Locker

A self-hosted, commercial-style parcel locker. A courier types a one-time code
on the keypad, the door releases, a motorised drum swallows the parcel into a
locked compartment, and the owner collects it later with a fingerprint. Cameras
record every open, an accelerometer watches for tampering, and GPS raises an
alarm if the whole unit is carried away.

Everything works **without internet**. The Raspberry Pi is the source of truth
and runs the full state machine locally; the cloud plane exists only so the
owner can watch and control it from anywhere.

---

## Table of contents

- [What it does](#what-it-does)
- [System architecture](#system-architecture)
- [Hardware](#hardware)
- [How a delivery works](#how-a-delivery-works)
- [State machine](#state-machine)
- [Alarms](#alarms)
- [Cloud plane — why it is shaped this way](#cloud-plane--why-it-is-shaped-this-way)
- [Video pipeline](#video-pipeline)
- [MQTT contract](#mqtt-contract)
- [Data model](#data-model)
- [Dashboard](#dashboard)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Security model](#security-model)
- [Operations](#operations)
- [Known gaps](#known-gaps)

---

## What it does

| Capability | How |
|---|---|
| **Delivery by one-time code** | Owner generates an OTP in the dashboard; courier types it on the 4×3 keypad. Single-use, time-limited, tied to one open→close cycle. |
| **Owner access by fingerprint** | AS608 optical sensor, up to 2 enrolled prints. Also unlockable remotely from the dashboard. |
| **Automatic parcel intake** | A DRV8825-driven drum rotates the parcel out of the accessible tray into the locked body, so the next courier cannot reach the previous parcel. |
| **Anti-brute-force** | 4 wrong codes → alarm + keypad lockout until the owner clears it. |
| **Forced-entry detection** | Hall sensor sees the door open with no active access grant → alarm. |
| **Tamper detection** | MPU6050 watches for vector deviation from a baseline while idle; armed automatically, disarmed only during authorised access. |
| **Anti-theft GPS** | NEO-8M fix compared against a stored origin; leaving the geofence radius raises an alarm. |
| **Photo evidence** | Both cameras capture on a timer whenever the door is open or an alarm is active. Stored on disk, mirrored to private cloud storage. |
| **Live video** | WebRTC from two USB cameras, viewable from anywhere. |
| **Push alerts** | Web Push (VAPID) straight from the Pi to the installed dashboard — no third-party push service. |
| **Installable app** | The dashboard is a full PWA: installs to the home screen, opens offline showing last-known state. |

---

## System architecture

Three tiers. The two ESP32 nodes never talk to each other — every message
routes through the Pi, so there is exactly one place that decides anything.

```mermaid
flowchart TB
    subgraph EDGE["Edge — inside the locker"]
        UI["<b>ESP32 · UI node</b><br/>keypad · fingerprint<br/>GPS · TFT · hall sensor"]
        CTRL["<b>ESP32 · Control node</b><br/>relays · stepper drum<br/>MPU6050 tamper"]
    end

    subgraph PI["Raspberry Pi 5 — source of truth"]
        MOSQ["Mosquitto<br/>MQTT + TLS :8883"]
        API["FastAPI backend<br/>state machine · OTP · auth"]
        SQL[("SQLite WAL<br/>locker.db")]
        MTX["MediaMTX<br/>RTSP · WHEP"]
        SYNC["cloud_sync worker"]
        DISK[("photos/<br/>JPEG on disk")]
    end

    subgraph CLOUD["Cloud plane"]
        SB["Supabase<br/>Postgres · Realtime<br/>Auth · Storage"]
        CF["Cloudflare Tunnel"]
        TURN["TURN relay"]
    end

    APP["<b>Dashboard PWA</b><br/>React · Vite · Vercel"]

    UI <-->|"TLS"| MOSQ
    CTRL <-->|"TLS"| MOSQ
    MOSQ <--> API
    API <--> SQL
    API --> MTX
    MTX --> DISK
    API -.->|"localhost REST"| SYNC
    SYNC --> SQL
    SYNC -->|"mirror up · secret key"| SB
    SYNC -->|"poll commands"| SB
    SYNC -->|"VAPID push"| APP
    MTX --> CF
    SB <-->|"Realtime websocket"| APP
    CF -->|"WHEP signalling"| APP
    TURN -.->|"relayed media"| APP

    style PI fill:#eef4ff,stroke:#2563EB
    style EDGE fill:#f6f6f6,stroke:#999
    style CLOUD fill:#f6f6f6,stroke:#999
```

**Why the Pi is the source of truth.** The internet, Supabase, and Vercel can
all be down and the locker still accepts deliveries, locks, alarms, and logs.
The cloud is a mirror plus a command queue, never a dependency.

**Why the Pi is NAT'd and still reachable.** The dashboard cannot call the Pi
directly. Instead the Pi *pushes* mirrors up and *polls* a `commands` table for
work. No inbound port is ever opened.

---

## Hardware

| Part | Role |
|---|---|
| Raspberry Pi 5 | Broker, database, state machine, camera server, cloud sync |
| 2 × ESP32 Dev Module | UI node and control node (same board, different firmware) |
| 4×3 membrane keypad | Courier code entry |
| AS608 optical fingerprint | Owner unlock, 2 enrolled slots |
| ST7735 TFT (SPI) | Local status display |
| NEO-8M GPS | Anti-move geofence |
| A3144 hall sensor + magnet | Door open/closed |
| 4-channel relay (active-LOW) | Solenoid strike, buzzer, light, spare |
| DRV8825 + NEMA stepper | Parcel intake drum, 1/32 microstep |
| 2 × limit switch | Drum HOME and DUMP end-stops |
| MPU6050 | Tamper / impact detection |
| 2 × USB webcam | Live view and photo evidence |
| 12 V supply | Solenoid + stepper rail, common ground with logic |

### Control node pin map

```
             ESP32 Dev Module (control)
        ┌──────────────────────────────────┐
  3.3V ─┤ VDD, RESET+SLEEP ────────────────┼─→ DRV8825
GPIO18 ─┤ STEP                             │
GPIO19 ─┤ DIR                              │
GPIO23 ─┤ ENABLE  (active-LOW)             │
        │                                  │
GPIO25 ─┤ Relay CH1 ───────────────────────┼─→ Solenoid strike
GPIO26 ─┤ Relay CH2 ───────────────────────┼─→ Buzzer
GPIO27 ─┤ Relay CH3 ───────────────────────┼─→ Interior light
GPIO14 ─┤ Relay CH4 ───────────────────────┼─→ spare
        │                                  │
GPIO21 ─┤ SDA ─────────────────────────────┼─→ MPU6050
GPIO22 ─┤ SCL                              │
        │                                  │
GPIO32 ─┤ Limit switch 1 ──────────────────┼─→ HOME  (rest / accept)
GPIO33 ─┤ Limit switch 2 ──────────────────┼─→ DUMP  (CCW end)
        └──────────────────────────────────┘
```

Relays are **active-LOW**. `DRV8825` M0/M1/M2 are hardwired to 3.3 V for 1/32
microstepping. Limit switches are `INPUT_PULLUP`, interrupt on FALLING. The 12 V
supply negative must share ground with the ESP32.

Timing constants live at the top of [control_node.ino](firmware/control_node/control_node.ino):
step pulse 300 µs (≈1.6 k steps/s), dump hold 5 s, pinch-safety settle 800 ms,
solenoid pulse 5 s, tamper threshold 0.30 g, watchdog 15 s.

### UI node pin map

```
              ESP32 Dev Module (UI)
        ┌──────────────────────────────────┐
GPIO18 ─┤ SCLK ┐                           │
GPIO23 ─┤ MOSI ├── ST7735 TFT (native VSPI)│
GPIO5  ─┤ CS   │   BL → 3.3V               │
GPIO27 ─┤ DC   │                           │
GPIO26 ─┤ RST  ┘                           │
        │                                  │
GPIO13 ─┤ row0 ┐                           │
GPIO14 ─┤ row1 ├── 4×3 keypad              │
GPIO25 ─┤ row2 │   cols: 33, 4, 21         │
GPIO32 ─┤ row3 ┘                           │
        │                                  │
GPIO34 ─┤ UART1 RX ←── AS608 TX            │
GPIO17 ─┤ UART1 TX ──→ AS608 RX            │
GPIO36 ─┤ WAK      ←── AS608 wake          │
        │                                  │
GPIO35 ─┤ UART2 RX ←── NEO-8M TX           │
GPIO16 ─┤ UART2 TX ──→ NEO-8M RX           │
        │                                  │
GPIO22 ─┤ Hall A3144 (INPUT_PULLUP)        │
GPIO19 ─┤ LED red   (active-LOW = locked)  │
GPIO2  ─┤ LED green (active-LOW = unlocked)│
        └──────────────────────────────────┘
```

GPIO 34/35/36 are input-only pins — fine for UART RX and the wake line, never
usable as outputs. TFT pins are declared in
[User_Setup_parcel.h](firmware/ui_node/User_Setup_parcel.h), which must be
copied into the vendored TFT_eSPI library.

Full wiring notes: [connections.md](connections.md) ·
[ESP32-Pinout.png](ESP32-Pinout.png)

---

## How a delivery works

```mermaid
sequenceDiagram
    autonumber
    participant O as Owner · PWA
    participant SB as Supabase
    participant PI as Pi backend
    participant U as UI node
    participant C as Control node

    O->>SB: insert command create_otp
    PI->>SB: poll commands
    PI->>PI: hash + store OTP
    PI->>SB: mirror otp row (code visible while usable)
    SB-->>O: Realtime push — code appears

    Note over U: Courier arrives, types the code
    U->>PI: parcel/ui/evt/keypad
    PI->>PI: verify → OTP_VERIFIED → UNLOCKING
    PI->>C: tamper disarm
    PI->>C: solenoid pulse 5000 ms
    Note over PI: WAIT_FOR_OPEN (7 s)

    U->>PI: parcel/ui/evt/hall — opened
    PI->>C: light on
    PI->>PI: start stream + photo loop
    Note over PI: WAIT_FOR_CLOSE (120 s)

    U->>PI: parcel/ui/evt/hall — closed
    PI->>C: stepper deliver_cycle
    Note over C: CCW→DUMP · hold 5 s · CW→HOME
    C->>PI: parcel/control/evt/stepper — done
    PI->>PI: consume OTP → COMPLETE → READY
    PI->>C: tamper arm
    PI->>SB: mirror events + photos
    SB-->>O: Realtime push — activity updates
```

Two details worth calling out:

- **The solenoid is a spring strike, not a motor.** It is energised for a fixed
  5 s pulse so the door can be pulled open, then re-locks *mechanically* when
  pushed shut. There is no "unlock" state to get stuck in.
- **The drum runs after the door closes,** never while it is open, so a hand
  cannot be in the way. Owner opens use `owner_present` (drum comes forward and
  stays) and `return_home` on close; delivery closes use the full
  `deliver_cycle`.

---

## State machine

Implemented in [state_machine.py](backend/app/state_machine.py). Every
transition is serialised behind one `asyncio.Lock`, so a keypad press and a
dashboard command can never interleave.

```mermaid
stateDiagram-v2
    [*] --> BOOT
    BOOT --> INITIALIZING
    INITIALIZING --> ALARM: alarm_active survived reboot
    INITIALIZING --> READY: actuators safe, tamper armed

    READY --> OTP_VERIFIED: valid OTP / fingerprint / remote unlock
    WAITING_FOR_OTP --> OTP_VERIFIED: valid OTP
    OTP_VERIFIED --> UNLOCKING
    UNLOCKING --> WAIT_FOR_OPEN: strike pulsed

    WAIT_FOR_OPEN --> WAIT_FOR_CLOSE: door opened
    WAIT_FOR_OPEN --> READY: 7 s timeout, OTP released

    WAIT_FOR_CLOSE --> LOCKING: door closed
    WAIT_FOR_CLOSE --> ALARM: open past 120 s

    LOCKING --> COMPLETE: stepper done
    LOCKING --> ALARM: stall or 180 s timeout
    COMPLETE --> READY: OTP consumed, tamper re-armed

    READY --> ALARM: forced door / tamper / GPS / brute force
    ALARM --> READY: owner clears from dashboard
```

`READY` and `WAITING_FOR_OTP` are the only states that accept an unlock
attempt. Anything else returns `busy:<state>` — which is what keeps the keypad
dead during an alarm.

---

## Alarms

| Reason | Trigger |
|---|---|
| `otp_bruteforce` | 4 wrong codes (`OTP_MAX_ATTEMPTS`) |
| `forced_door` | Hall sensor opens while in `READY` / `WAITING_FOR_OTP` |
| `door_left_open` | Door open past `door_open_timeout_s` (120 s) |
| `stepper_stall` | Drum never reached its limit switch during an active cycle |
| `stepper_timeout` | No `done`/`stall` from the control node within 180 s |
| `tamper` | MPU6050 deviation > 0.30 g while armed |
| `gps_moved` | Fix outside `gps_geofence_radius_m` of the stored origin |

Raising an alarm sounds the buzzer, turns the light on, starts the camera stream
and photo loop, sends a Web Push alert, and **persists `alarm_active=1`** — so
cutting power and rebooting does not silence it. Only an explicit
`clear_alarm` from the dashboard resets it.

One deliberate exception: a stall on a plain `home` command (bring-up, or
recovery after an alarm) logs a warning instead of alarming. The drum position
is unknown but nothing is mid-cycle, so it is a fault, not a break-in.

---

## Cloud plane — why it is shaped this way

The Pi sits behind NAT with no inbound ports. The dashboard is a static bundle
on Vercel that only ever talks to Supabase. They meet in the middle:

```mermaid
flowchart LR
    subgraph P["Raspberry Pi"]
      S["cloud_sync.py"]
    end
    subgraph SBX["Supabase"]
      M["mirror tables<br/>events · gps · otp<br/>photos · settings · device_state"]
      Q["commands<br/>pending → done/error"]
      ST["Storage<br/>private parcel-photos"]
      PS["push_subscriptions"]
    end
    A["Dashboard PWA"]

    S -->|"UP · upsert with SECRET key"| M
    S -->|"UP · JPEG upload"| ST
    Q -->|"DOWN · poll pending"| S
    S -->|"write result"| Q
    A -->|"read · RLS authenticated"| M
    A -->|"insert intent"| Q
    A -->|"signed URL, 1 h"| ST
    A -->|"register browser"| PS
    PS -->|"read + VAPID sign"| S
    S -.->|"Web Push"| A
```

**Directions are strictly one-way per table.** The Pi writes mirrors and the
dashboard reads them; the dashboard writes commands and the Pi reads them. RLS
enforces exactly that — the `authenticated` role can `select` mirrors and
`insert` commands, nothing more. The Pi uses the secret key, which bypasses RLS,
and that key never leaves the Pi.

**Command types:** `create_otp`, `verify_otp`, `unlock`, `clear_alarm`,
`cancel_otp`, `set_setting`, `set_origin`. `cloud_sync` translates each into a
localhost REST call to the FastAPI backend and writes the result back.

**Liveness.** `device_state` carries a 20-second heartbeat, not just
change-events, so a frozen `updated_at` is unambiguous evidence the Pi is gone.
The dashboard shows *"Locker offline · last seen 4 min ago"* rather than a stale
"Secure".

**OTP codes in the cloud.** The plaintext code is mirrored **only while it is
still usable**, so the owner can read it off their phone and forward it to a
courier. It is wiped on use, expiry, or cancellation. The bcrypt hash never
leaves the Pi.

---

## Video pipeline

Neither webcam exposes H.264 natively (verified: MJPG + YUYV only) and the
Pi 5 has no hardware H.264 encoder, so software x264 is unavoidable. Both
encoders run **continuously** — measured at ~62 % of one core out of four and
+0.6 °C, which is cheaper than the multi-second first-frame delay that
on-demand spawning caused.

```mermaid
flowchart LR
    W0["USB webcam<br/>MJPG 1280×720@15"] --> F0["ffmpeg libx264<br/>ultrafast · zerolatency<br/>-g 15 · 1500 kbps"]
    F0 --> R["RTSP<br/>127.0.0.1:8554"]
    R --> MTX["MediaMTX"]
    MTX --> WHEP["WHEP :8889<br/>SDP offer/answer"]
    MTX --> GRAB["ffmpeg -frames:v 1<br/>photo capture"]
    WHEP --> CFT["Cloudflare Tunnel<br/>signalling only, HTTP"]
    CFT --> BR["Browser<br/>RTCPeerConnection"]
    MTX -.->|"media · UDP direct"| BR
    MTX -.->|"media · relayed"| TR["TURN relay"]
    TR -.-> BR

    style CFT fill:#fff4e5,stroke:#d97706
    style TR fill:#fff4e5,stroke:#d97706
```

**The tunnel carries signalling only.** WebRTC media is UDP; Cloudflare Tunnel
proxies HTTP/TCP. On the locker's own LAN the browser connects directly and uses
zero relay bandwidth. Away from it, media has no route without a **TURN relay** —
which is why one is required for remote viewing. Credentials are minted on the
Pi and parked in the `turn_credentials` table; they are never hardcoded in the
bundle.

MediaMTX also needs a global `webrtcICEServers2` STUN entry, or it advertises
only `127.0.0.1` and its private LAN address as candidates. See
[deploy/mediamtx/paths.yml](deploy/mediamtx/paths.yml).

**Photos come from the RTSP stream, not the device.** The always-on encoders
hold `/dev/videoN` open, and a USB webcam allows only one capturing reader — a
second `ffmpeg` against the device returns `Device or resource busy`. Grabbing a
frame off the stream instead also raised capture resolution from 640×480 to
1280×720.

---

## MQTT contract

Mosquitto listens on loopback `1883` (plaintext, backend only) and `8883`
(TLS, nodes only), with per-client credentials and ACLs. This contract must
match on both sides or the locker silently does nothing.

| Direction | Topic | Payload |
|---|---|---|
| UI → Pi | `parcel/ui/evt/keypad` | `{code}` |
| UI → Pi | `parcel/ui/evt/fingerprint` | `{slot}` |
| UI → Pi | `parcel/ui/evt/hall` | `{event: opened\|closed}` |
| UI → Pi | `parcel/ui/evt/gps` | `{lat, lng, accuracy}` |
| Pi → UI | `parcel/ui/cmd/display` | `{state}` |
| Pi → Control | `parcel/control/cmd/solenoid` | `{action: pulse, ms}` / `{action: lock}` |
| Pi → Control | `parcel/control/cmd/stepper` | `{action: deliver_cycle \| owner_present \| return_home \| home}` |
| Pi → Control | `parcel/control/cmd/buzzer` | `{action: on\|off\|chirp\|reject}` |
| Pi → Control | `parcel/control/cmd/light` | `{action: on\|off}` |
| Pi → Control | `parcel/control/cmd/tamper` | `{action: arm\|disarm}` |
| Control → Pi | `parcel/control/evt/stepper` | `{result: done\|stall, action}` |
| Control → Pi | `parcel/control/evt/tamper` | `{magnitude, ...}` |
| Control → Pi | `parcel/control/evt/ack` | `{cmd, action, ok}` |
| Both → Pi | `parcel/system/heartbeat/{ui,control}` | liveness |
| Pi → Both | `parcel/system/state` | `{state}` |

---

## Data model

### Local — SQLite, WAL, source of truth

[backend/schema.sql](backend/schema.sql)

| Table | Holds |
|---|---|
| `users` | Owner records, `fingerprint_slot` → AS608 template id |
| `otp` | `code_hash` always; `code` plaintext **only while usable**; status, attempts, expiry |
| `events` | Every transition, unlock, alarm, door, tamper, photo trigger — `detail` is JSON |
| `gps` | Fixes plus a `moved` geofence-breach flag |
| `photos` | **Metadata only** — path, bytes, camera, `uploaded`. JPEGs live on disk, never as BLOBs |
| `settings` | Key/value tunables, including the persisted `state` and `alarm_active` |
| `system_logs` | Operational log with levels |

Tunables in `settings`: `gps_origin_lat/lng`, `gps_geofence_radius_m` (50),
`door_open_timeout_s` (120), `unlock_open_timeout_s` (7), `stepper_timeout_s`
(180), `solenoid_pulse_ms` (5000), `photo_interval_s` (10), `storage_cap_gb`
(20), `tamper_enabled`.

### Cloud — Supabase Postgres

[supabase/schema.sql](supabase/schema.sql) — mirrors of the tables above keyed
on the same ids, plus `device_state`, `commands`, `push_subscriptions`, and
`turn_credentials`. Every table has RLS enabled.

---

## Dashboard

React 18 + Vite 5 + TypeScript, deployed to Vercel with root directory
`dashboard`. Mobile-first, single blue accent, bottom navigation.

| Route | Purpose |
|---|---|
| `/` | Status hero, unlock, active-code count, broker health, recent captures and activity |
| `/otp` | Generate, view, and cancel delivery codes |
| `/camera` | Live WHEP players for both cameras |
| `/activity` | Events and photo gallery, paginated |
| `/gps` | Fix history, geofence origin |
| `/diagnostics` | Node heartbeats, system logs |
| `/settings` | Tunables |
| `/profile` | Display name, push notification toggle |

**Realtime, not polling.** `useLive` subscribes to Supabase `postgres_changes`
for the tables a view depends on and re-runs its query on push, with a slow
safety poll covering a dropped socket.

**Offline.** Every `useLive` result is cached in `localStorage`, keyed by table
*and a hash of the query function*, so the installed app opens showing real
content with no network. Camera connections are suppressed entirely while the
locker is known offline.

**PWA.** `vite-plugin-pwa` in `injectManifest` mode with a hand-written
[sw.ts](dashboard/src/sw.ts): precached app shell, an explicit `NavigationRoute`
for SPA deep links, `CacheFirst` for photos keyed by path (signed URLs carry a
per-request token, so caching by full URL would always miss), plus `push` and
`notificationclick` handlers that badge the app icon.

---

## Repository layout

| Path | What |
|---|---|
| `backend/app/` | FastAPI app — `main.py`, `state_machine.py`, `mqtt_bridge.py`, `otp_service.py`, `camera.py`, `db.py`, `security.py` |
| `backend/cloud_sync.py` | Supabase mirror worker, command executor, Web Push sender, TURN publisher |
| `backend/schema.sql` | Local SQLite schema |
| `dashboard/` | React + Vite + TS PWA |
| `firmware/control_node/` | Relays, stepper, tamper |
| `firmware/ui_node/` | Keypad, fingerprint, GPS, TFT, hall |
| `firmware/ui/` | Fingerprint enrollment and bench-test sketches |
| `deploy/` | systemd units, mosquitto config, MediaMTX paths, `.env` templates |
| `supabase/schema.sql` | Cloud schema, RLS policies, storage policy |
| `info/` | Frozen subsystem design docs (01–11) |
| `docs/behavior.md` | Actuation semantics — read before touching the stepper |
| `TFT_eSPI-master/` | Vendored display library, tuned for this build |
| `CHANGES.md` | Running change log |
| `CHECKLIST.md` | Remaining bring-up steps |

---

## Getting started

### 1. Raspberry Pi

```bash
python -m venv ~/parcel/backend/venv
~/parcel/backend/venv/bin/pip install -r backend/requirements.txt
sqlite3 ~/parcel/data/locker.db < backend/schema.sql
```

Copy the two templates from `deploy/env/` into `~/parcel/backend/.env` and
`~/parcel/cloud_sync/.env`, fill them, and `chmod 600` both. Generate the
mosquitto password file, ACL file, and a self-signed CA + server cert whose SAN
includes `DNS:parcel.local`. Copy the systemd units from `deploy/systemd/` and
append `deploy/mediamtx/paths.yml` to the stock `mediamtx.yml`.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mosquitto parcel-backend parcel-cloud mediamtx cloudflared
```

Full detail: [deploy/README.md](deploy/README.md)

### 2. Supabase

Paste [supabase/schema.sql](supabase/schema.sql) into the SQL Editor and run it.
Create a **private** storage bucket named `parcel-photos`.

### 3. Firmware

Install ESP32 core 3.x and the libraries `PubSubClient`, `ArduinoJson` v7,
`TFT_eSPI`, `Keypad`, `Adafruit Fingerprint Sensor Library`, `TinyGPSPlus`.
Copy each `config.example.h` → `config.h` and fill in WiFi, MQTT credentials,
and the CA certificate. Copy `ui_node/User_Setup_parcel.h` into the TFT_eSPI
library's `User_Setup.h`.

```bash
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/control_node
arduino-cli upload  --fqbn esp32:esp32:esp32 -p COMx firmware/control_node

arduino-cli compile --fqbn esp32:esp32:esp32 firmware/ui_node
arduino-cli upload  --fqbn esp32:esp32:esp32 -p COMy firmware/ui_node
```

Run `firmware/ui/fingerprint_enroll_demo/` once to enroll owner prints into
slots 1 and 2 before relying on fingerprint unlock.

Full detail: [firmware/README.md](firmware/README.md)

### 4. Dashboard

```bash
cd dashboard
cp .env.example .env      # Supabase URL + publishable key, VITE_CAMERA_BASE
npm install
npm run dev
```

Deploy to Vercel with root directory `dashboard`. `VITE_CAMERA_BASE` points at
the Cloudflare tunnel hostname serving MediaMTX's WHEP endpoint.

---

## Security model

**Trust boundary.** The Pi trusts nothing from the network. The dashboard holds
no privilege beyond "read mirrors, insert commands" — even a fully compromised
browser session cannot reach the hardware except through command types the
backend explicitly implements.

**Keys.**

| Secret | Lives | Never |
|---|---|---|
| Supabase **secret** key | `~/parcel/cloud_sync/.env`, `chmod 600` | In the repo or the client bundle |
| Supabase **publishable** key | Client bundle — safe by design, RLS-gated | — |
| MQTT credentials | `firmware/*/config.h`, `~/parcel/secrets/` | Committed |
| WiFi credentials | `firmware/*/config.h` | Committed |
| VAPID private key | Pi only | Client-side |
| TURN credentials | Pi `.env`, published to a read-only table | Hardcoded in the bundle |
| Owner password | bcrypt hash in `backend/.env` | Stored in plaintext |

`SUPABASE.MD`, `firmware/*/config.h`, `**/.env`, `**/secrets/`, and `*.zip` are
git-ignored. **Never commit MQTT passwords, the Supabase secret key, or WiFi
credentials.**

**OTP handling.** Codes are bcrypt-hashed at rest; the plaintext copy exists
only while the code is usable and is wiped on use, expiry, or cancellation.
Single-use, bound to one open→close cycle, and released back to `active` if the
courier never actually opens the door.

**Photos.** The `parcel-photos` bucket is private and not listable. The
dashboard mints short-lived signed URLs; `anon` gets nothing.

---

## Operations

| Symptom | Look at |
|---|---|
| Dashboard says "Locker offline" | `systemctl status parcel-cloud`; `device_state.updated_at` should tick every 20 s |
| Broker tile shows "Down" | `systemctl status mosquitto`; check node heartbeat topics |
| Live camera works at home, not remotely | TURN credentials expired, or `webrtcICEServers2` missing from `mediamtx.yml` |
| Camera stream dead | `lsusb` — are the webcams actually attached? Then `systemctl status mediamtx` |
| Photos captured at 0 bytes | Encoder holding the device; capture must come from RTSP, not `/dev/videoN` |
| Drum stalls on `home` | Limit switch not reached — logged as a warning, not an alarm. Check switch wiring |
| Drum turns the wrong way | Swap `DIR_TO_DUMP` / `DIR_TO_HOME` in `control_node.ino` |
| Keypad needs long presses | Anything blocking the ESP32 loop; see the per-field redraw and fingerprint throttling in `ui_node.ino` |

Services: `parcel-backend`, `parcel-cloud`, `mediamtx`, `mosquitto`,
`cloudflared`. Logs via `journalctl -u <service> -f`.

---

## Known gaps

- **No offline alarm.** Push notifications originate *from* the Pi, so a locker
  that loses power notifies nobody. A cloud-side heartbeat watcher would close
  this — it is the largest remaining hole.
- **No battery backup.** Cutting mains silently disables everything.
- **OTP is shown in full on the TFT**, readable over a shoulder.
- **GPS origin not yet set** — needs one outdoor fix with sky view before the
  geofence does anything.
- **Tamper disabled** until the MPU6050 is physically mounted.
- **Single parcel assumption** in the flow, though the drum has capacity for
  several.

See [CHECKLIST.md](CHECKLIST.md) for the live bring-up list and
[CHANGES.md](CHANGES.md) for the change log.
