# HANDOFF — Smart Parcel Locker

A technical handoff for anyone (human or a fresh Claude Code session) picking up
this project. Everything here is derived from the actual code in this repo as of
the current `main`. Where something is not yet built or not yet verified, it says
so explicitly.

> Companion doc: [`BEHAVIOUR.md`](BEHAVIOUR.md) describes the system in plain
> English. The authoritative behaviour spec for the firmware/backend is
> [`docs/behavior.md`](docs/behavior.md); physical wiring is in
> [`connections.md`](connections.md).

---

## 1. Project overview & purpose

A commercial-style **smart parcel locker**. A courier is given a one-time code
(OTP) that opens the locker once; the owner opens it with a fingerprint. It has a
live camera, GPS anti-move theft detection, tamper (accelerometer) detection,
full event logging, and a web dashboard.

**Design principle: local-first.** The Raspberry Pi is the single source of truth
and works fully offline (OTP verification, unlocking, alarms, logging all happen
on the Pi). A cloud plane (Supabase) exists only so the internet-hosted dashboard
can reach the Pi, which sits behind home NAT. If the cloud is down, the locker
still works; only remote dashboard control pauses.

**Physical mechanism:** a stepper-driven **rotating drum**. `HOME` (limit switch
on GPIO32) is the rest / parcel-accept position; `DUMP` (limit switch on GPIO33)
is the far end where a delivered parcel drops into a sealed inner bin, or where
accumulated parcels are presented to the owner. The lock is a **spring-loaded
electric strike**: energising it releases the door; it re-locks mechanically when
the door is pushed shut.

---

## 2. System architecture

Three planes:

```
┌─────────────── LOCAL PLANE (authoritative, offline-capable) ───────────────┐
│                                                                            │
│   ESP32 "UI node"  ──MQTT/TLS─┐                                            │
│   (keypad, AS608 FP,          │      ┌────────── Raspberry Pi 5 ─────────┐ │
│    NEO-8M GPS, ST7735          ├─────►│ Mosquitto (TLS 8883 / loopback    │ │
│    TFT, hall, status LED)     │      │   1883)                            │ │
│                                │      │ FastAPI backend + State Machine    │ │
│   ESP32 "control node" ─MQTT/TLS─────►│ SQLite (WAL, source of truth)      │ │
│   (4-ch relay, DRV8825         │      │ MediaMTX (2 USB webcams, WebRTC)   │ │
│    stepper + 2 limit sw,       │      │ cloud_sync worker                  │ │
│    MPU6050 tamper)             │      └───────┬───────────────┬───────────┘ │
│   (the two ESP32s NEVER talk to each other)   │               │             │
└───────────────────────────────────────────────┼───────────────┼─────────────┘
                                                 │ REST (secret) │ WebRTC via
                                    ┌────────────▼──────┐        │ Cloudflare
                                    │  Supabase (cloud) │        │ Tunnel
                                    │  - mirror tables  │        │
                                    │  - commands bus   │        │
                                    │  - Auth + RLS     │        │
                                    └────────────┬──────┘        │
                                                 │ reads/writes  │
                                    ┌────────────▼───────────────▼──────┐
                                    │  Dashboard (React/Vite on Vercel) │
                                    └────────────────────────────────────┘
```

- **UI node** and **control node** are both **ESP32 Dev Modules** (identical
  boards, distinguished only by firmware + MQTT identity). They connect to the
  Pi's Mosquitto broker over **MQTT/TLS (8883)** using `parcel.local` (mDNS, so a
  DHCP IP change doesn't break them; the TLS cert SAN includes `DNS:parcel.local`).
- The **Pi backend** (FastAPI) runs the **state machine** — it is the only thing
  that decides to unlock, alarm, etc. The ESP32s only sense and actuate.
- **cloud_sync** pushes read-only mirrors *up* to Supabase and pulls dashboard
  *commands* down, executing them against the local FastAPI.
- The **dashboard** talks **only to Supabase** — never directly to the Pi. This
  is what lets it be a normal Vercel deployment.
- **Live camera** bypasses Supabase (which can't stream video): MediaMTX serves
  WebRTC, exposed publicly through a **Cloudflare Tunnel** at `cam.<domain>`.

---

## 3. Tech stack & dependencies (with versions)

### Raspberry Pi backend (`backend/`)
- **Raspberry Pi 5**, Debian 13 (trixie), **Python 3.13.5**
- Pinned in [`backend/requirements.txt`](backend/requirements.txt):
  - fastapi 0.139.0, uvicorn[standard] 0.50.2, pydantic 2.13.4
  - paho-mqtt 2.1.0 (uses `CallbackAPIVersion.VERSION2`)
  - aiosqlite 0.22.1
  - python-dotenv 1.2.2
  - bcrypt 5.0.0 (used directly — **not** passlib, see §8)
  - PyJWT 2.13.0
  - httpx 0.28.1 (cloud_sync's Supabase REST client)
  - python-multipart 0.0.32 (OAuth2 form login)
- **Mosquitto** MQTT broker, **SQLite** (WAL), **MediaMTX** (camera), **ffmpeg**
  (photo grabs + camera transcode), **cloudflared** (tunnel) — system packages.

### Dashboard (`dashboard/`)
- React 18.3.1, react-dom 18.3.1, react-router-dom 6.26.2
- @supabase/supabase-js 2.58.0
- Vite 5.4.6, TypeScript 5.5.4, @vitejs/plugin-react 4.3.1
- Build: `tsc -b && vite build`. Deploys to **Vercel**.

### Firmware (`firmware/`)
- **Arduino-ESP32 core 3.x** (verified on 3.3.8), FQBN `esp32:esp32:esp32` for
  **both** nodes.
- Libraries (Arduino Library Manager): PubSubClient, ArduinoJson (**v7**),
  TFT_eSPI, Keypad, Adafruit Fingerprint Sensor Library, TinyGPSPlus.
- `TFT_eSPI` is also **vendored** in `TFT_eSPI-master/` (tuned build); the UI node
  needs `firmware/ui_node/User_Setup_parcel.h` copied into the library.

### Cloud (`supabase/`)
- Supabase (Postgres + Auth + RLS + PostgREST). Schema in
  [`supabase/schema.sql`](supabase/schema.sql).

---

## 4. Project structure

```
parcel/
├── README.md                    Project intro (⚠ stale on one point — see §9)
├── HANDOFF.md                   This file
├── BEHAVIOUR.md                 Plain-English behaviour description
├── connections.md               Exact GPIO wiring for both ESP32 nodes
├── docs/behavior.md             Authoritative behaviour spec (firmware+backend)
├── requirements.txt             (none at root; see backend/requirements.txt)
│
├── backend/                     Raspberry Pi application
│   ├── requirements.txt         Pinned Python deps
│   ├── schema.sql               SQLite schema (local source of truth)
│   ├── cloud_sync.py            Supabase sync worker (own service)
│   └── app/                     FastAPI app package
│       ├── main.py              FastAPI entrypoint, REST API, lifespan wiring
│       ├── config.py            Settings from env (.env)
│       ├── db.py                Async SQLite layer (single conn, serialized)
│       ├── security.py          bcrypt password + JWT bearer (local API guard)
│       ├── otp_service.py       OTP create/verify/consume/expire + brute-force
│       ├── state_machine.py     THE core logic — states, transitions, timers
│       ├── mqtt_bridge.py       paho MQTT <-> asyncio bridge, topic dispatch
│       └── camera.py            Photo capture (files), stream flag, 20GB janitor
│
├── firmware/
│   ├── README.md                Pin maps, build/flash instructions
│   ├── control_node/
│   │   ├── control_node.ino     Relay + DRV8825 stepper + MPU6050 tamper
│   │   └── config.example.h     WiFi/MQTT/CA template (real config.h gitignored)
│   ├── ui_node/
│   │   ├── ui_node.ino          Keypad + fingerprint + GPS + TFT + hall + LED
│   │   ├── User_Setup_parcel.h  TFT_eSPI pin config (copy into the library)
│   │   └── config.example.h     WiFi/MQTT/CA template
│   └── ui/fingerprint_enroll_demo/
│       └── fingerprint_enroll_demo.ino   One-off: enroll up to 2 owner prints
│
├── dashboard/                   React + Vite + TS (Supabase-only data layer)
│   ├── .env.example             VITE_SUPABASE_URL / _ANON_KEY / _CAMERA_BASE
│   ├── src/
│   │   ├── main.tsx, App.tsx     Entry + routes
│   │   ├── supabase.ts, auth.tsx Supabase client + Auth context
│   │   ├── api.ts                Data layer: mirror reads + command bus
│   │   ├── components/           Layout, StatePill, usePoll hook
│   │   └── pages/                Home, Otp, Events, Gps, Camera, Photos,
│   │                             Diagnostics, Settings, Login
│   └── package.json
│
├── supabase/schema.sql          Cloud mirror tables + commands bus + RLS
│
├── deploy/                      Non-secret Pi infra config (reproducible rebuild)
│   ├── README.md                Install-on-fresh-Pi steps
│   ├── systemd/                 parcel-backend / parcel-cloud / mediamtx units
│   ├── mosquitto/parcel.conf    Broker listeners + auth/ACL
│   ├── mediamtx/paths.yml       cam0/cam1 on-demand transcode paths
│   └── env/                     backend.env.example, cloud_sync.env.example
│
├── info/                        FROZEN original design docs (see §8 — some are
│                                superseded by later decisions)
└── TFT_eSPI-master/             Vendored display library
```

---

## 5. Setup & installation

### 5a. Raspberry Pi backend (the authoritative node)
Full steps are in [`deploy/README.md`](deploy/README.md). Summary:
1. `git clone` the repo to `~/parcel` on the Pi.
2. `python -m venv ~/parcel/backend/venv` then
   `~/parcel/backend/venv/bin/pip install -r backend/requirements.txt`.
3. Create the DB: `sqlite3 ~/parcel/data/locker.db < backend/schema.sql`.
4. Secrets (recreate per host, never committed):
   - `~/parcel/backend/.env` from `deploy/env/backend.env.example`
   - `~/parcel/cloud_sync/.env` from `deploy/env/cloud_sync.env.example`
   - `/etc/mosquitto/passwd` (`mosquitto_passwd`) + `/etc/mosquitto/aclfile`
   - `/etc/mosquitto/certs/` self-signed CA + server cert/key (**SAN must include
     `DNS:parcel.local`**); copy the CA to `~/parcel/ca.crt` for the ESP32s.
5. Copy `deploy/systemd/*.service` to `/etc/systemd/system/`, `parcel.conf` to
   `/etc/mosquitto/conf.d/`, and append `deploy/mediamtx/paths.yml` to the stock
   `~/parcel/mediamtx/mediamtx.yml`.
6. `sudo systemctl daemon-reload && sudo systemctl enable --now mosquitto
   parcel-backend parcel-cloud mediamtx cloudflared`.

### 5b. Dashboard
```bash
cd dashboard
cp .env.example .env      # fill in Supabase URL + anon key + camera base
npm install
npm run dev               # or: npm run build  ->  deploy dist/ to Vercel
```
Supabase setup: paste `supabase/schema.sql` into the Supabase SQL editor and run
it; create the owner user in Supabase Auth (email/password).

### 5c. Firmware
1. In each of `firmware/control_node/` and `firmware/ui_node/`, copy
   `config.example.h` → `config.h` and fill WiFi SSID/pass, the node's MQTT
   password (from `~/parcel/secrets/mqtt_credentials.txt`), and paste
   `~/parcel/ca.crt` into `CA_CERT`.
2. UI node only: copy `firmware/ui_node/User_Setup_parcel.h` contents into the
   TFT_eSPI library's `User_Setup.h`.
3. Build/flash (see `firmware/README.md`):
   ```bash
   arduino-cli compile --fqbn esp32:esp32:esp32 firmware/control_node
   arduino-cli upload  --fqbn esp32:esp32:esp32 -p COM3  firmware/control_node
   arduino-cli compile --fqbn esp32:esp32:esp32 firmware/ui_node
   arduino-cli upload  --fqbn esp32:esp32:esp32 -p COM14 firmware/ui_node
   ```
   (Control node = **COM3**, UI node = **COM14** on the current dev machine.)
   GPIO2 on the UI node is a strapping pin — you may need to hold BOOT when
   flashing.
4. Run `fingerprint_enroll_demo` once to enroll up to 2 owner prints (IDs 1, 2).

---

## 6. Environment variables & config

### `backend/.env` (Pi, chmod 600) — see `deploy/env/backend.env.example`
| Var | Purpose | Default in `config.py` |
|-----|---------|------------------------|
| `DB_PATH` | SQLite path | `~/parcel/data/locker.db` |
| `PHOTOS_DIR` | photo storage | `~/parcel/photos` |
| `CA_CERT` | CA path (unused by backend loopback) | `~/parcel/ca.crt` |
| `MQTT_HOST`/`PORT` | broker (loopback plaintext) | `127.0.0.1` / `1883` |
| `MQTT_USER`/`PASS` | backend MQTT creds | `pi-backend` / — |
| `JWT_SECRET` | signs local API tokens (also read by cloud_sync) | `dev-insecure-secret` |
| `JWT_TTL_MIN` | token lifetime | `720` |
| `OWNER_USER` / `OWNER_PASS_HASH` | local API owner login (bcrypt hash) | `owner` / — |
| `OTP_MAX_ATTEMPTS` | wrong tries → ALARM + keypad lock | `4` |
| `OTP_DEFAULT_TTL_MIN` | OTP unused-expiry | `480` (8h) |
| `CAM0_DEVICE` / `CAM1_DEVICE` | webcam nodes | `/dev/video0` / `/dev/video2` |

### `cloud_sync/.env` (Pi) — see `deploy/env/cloud_sync.env.example`
`SUPABASE_URL`, `SUPABASE_SECRET` (service key, **bypasses RLS — never expose**),
optional `API_BASE` (defaults to `http://127.0.0.1:8000`). It also loads
`backend/.env` first for `JWT_SECRET` + `DB_PATH`.

### `dashboard/.env` — see `dashboard/.env.example`
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (publishable — safe in the client
bundle), `VITE_CAMERA_BASE` (e.g. `https://cam.<domain>`).

### Tunable runtime settings (SQLite `settings` table, editable from the dashboard)
Seeded by `schema.sql`: `gps_origin_lat/lng` (blank), `gps_geofence_radius_m=50`,
`door_open_timeout_s=120`, `photo_interval_s=10`, `storage_cap_gb=20`,
`state=BOOT`. Others are read with code-default fallbacks and only appear in the
table once written: `unlock_open_timeout_s=7`, `solenoid_pulse_ms=5000`,
`stepper_timeout_s=30`, plus `alarm_active`, `alarm_reason`, `stream_active`.

---

## 7. How to run / build / test

- **Backend (Pi):** runs as systemd `parcel-backend` (uvicorn `app.main:app` on
  `0.0.0.0:8000`). Health check: `GET /health` → `{ok, state, mqtt}`.
- **Cloud sync (Pi):** systemd `parcel-cloud` (`python cloud_sync.py`), polls
  every ~1.5 s, pushes mirrors every ~3 s.
- **Dashboard:** `npm run dev` (local) / `npm run build` → Vercel.
- **Firmware:** `arduino-cli compile/upload` as above.
- **Tests:** ⚠ **There is no automated test suite** in this repo (no pytest, no
  vitest, no CI). Verification to date has been manual: `/health`, watching MQTT
  topics, the dashboard's "Test verify" box (Otp page) which really unlocks, and
  the round-trip command-bus check (dashboard → Supabase → Pi → result).

### SSH to the Pi (dev machine, Windows)
`parcel.local` over mDNS, user `aryan`. It is DHCP (no static IP); if mDNS fails,
find the current IP on the LAN. (Access details are in the private memory file
`pi-ssh-access`, not in this repo.)

---

## 8. Key architectural decisions & why

- **Pi is the source of truth; ESP32s only sense/actuate.** Keeps all security
  logic in one place; the locker can't be tricked by a compromised node into
  unlocking, and it works offline.
- **Local-first + Supabase relay** (not a cloud-native design). The Pi is behind
  home NAT and can't be reached by Vercel directly. Supabase is a
  mirror-up / command-down bridge so the dashboard never needs a direct Pi
  connection. A cloud outage doesn't stop the locker.
- **Command bus over direct API.** The dashboard inserts intent rows into
  `commands`; the Pi polls, executes against its own FastAPI, and writes back a
  result. `api.ts::runCommand` polls the row until resolved. Avoids exposing the
  Pi and keeps one execution path (local API) for both local and remote actions.
- **mDNS `parcel.local`** instead of a static IP — the Pi's DHCP lease changes.
  The TLS cert SAN includes `DNS:parcel.local` so validation still passes.
- **Spring-strike solenoid = timed pulse, not hold.** The control node energises
  CH1 for a fixed 5 s window then auto-releases (in `loop()`), so the coil is
  never held energised (overheat/duty safety). The door re-locks mechanically on
  push — no "close" command needed.
- **Stepper is switch-terminated, not step-counted.** Motion is slow and stops on
  a limit switch (hardware interrupt **and** a redundant poll). A **time (8 s) +
  step-count cap** aborts a move that never reaches its switch (dead switch/jam)
  and reports `stall` → the Pi alarms. An interrupt alone can't protect against a
  dead switch (it never fires), hence the cap.
- **Tamper armed while idle, disarmed during authorised access + tray motion**,
  re-armed once the drum reports home — recapturing the MPU baseline each arm so
  normal settling during a delivery can't false-trigger.
- **Alarm is persisted** (`alarm_active` in SQLite), so an unacknowledged alarm
  survives a reboot — on boot the Pi goes straight back into ALARM.
- **Photos are files on disk; only metadata in SQLite** (never BLOBs); a janitor
  enforces a 20 GB cap, oldest-first.
- **bcrypt used directly** (not passlib): passlib's bcrypt backend broke against
  modern bcrypt (`module 'bcrypt' has no attribute '__about__'`).
- **UI node is a classic ESP32 Dev Module** (changed from an earlier ESP32-S3
  plan). Both nodes are now the same board. (The root `README.md` still says
  "ESP32-S3 Super Mini" for the UI node — that line is stale; see §9.)
- **`info/` docs are frozen originals** and some are superseded: e.g. they say the
  UI firmware is ESP-IDF (it's Arduino-ESP32) and reference the S3. Treat
  `docs/behavior.md` + `connections.md` + this file as current truth.

---

## 9. Known issues, bugs & limitations

- **`README.md` is stale on one point:** it lists the UI node as "ESP32-S3 Super
  Mini". The actual board is an **ESP32 Dev Module** (see `firmware/`,
  `docs/behavior.md`, `connections.md`). Worth a one-line fix.
- **No automated tests / CI.** Manual verification only.
- **Live camera playback is unverified end-to-end.** `pages/Camera.tsx` points a
  plain `<video src="{CAM_BASE}/cam0/whep">` at MediaMTX's WHEP endpoint. WHEP is
  a WebRTC signalling endpoint, not a directly-playable media URL — a `<video
  src>` may not negotiate it without a WHEP/WebRTC client (MediaMTX also serves a
  reader page at `/cam0`). **Verify this actually renders video; it may need a
  WHEP client or an iframe to MediaMTX's own page.**
- **Photo *images* are not remotely viewable.** Only photo **metadata** is
  mirrored to Supabase; the JPEG files stay on the Pi (`uploaded` stays 0, no
  Supabase Storage upload path is implemented). The dashboard Photos page shows
  rows/paths, not images. Remote *live* view works (WebRTC); remote *stills* do
  not yet.
- **`camera.py::enforce_cap`** computes `shutil.disk_usage(root)` into `total`
  but then uses the summed tracked-file bytes instead — the `disk_usage` call is
  a dead/placeholder line (harmless).
- **Unused/transient states.** `WAITING_FOR_OTP` and `ERROR` are defined in the
  `State` enum but never assigned; `OTP_VERIFIED` and `COMPLETE` are set only
  transiently. Not a bug, just dead surface area.
- **CORS is wide open** on the FastAPI (`allow_origins=["*"]`). The API is only
  meant to be reached on the LAN / via cloud_sync's loopback call, but tighten if
  it's ever exposed.
- **MQTT TLS is server-auth only** (`require_certificate false`); nodes
  authenticate with username/password over TLS, not client certs.
- **Single owner.** One local API owner (env creds) and one Supabase Auth user;
  no multi-user/roles despite a `users` table + `role` column existing in schema.
- **Camera-absent graceful degrade:** if a `/dev/video*` device is missing,
  `capture_all` writes a metadata row with `path="(pending:camN)"` and `bytes=0`
  instead of a real file — expected until the webcams are confirmed enumerating.

---

## 10. What's complete vs. in progress

**Complete (code):**
- Full backend: state machine, OTP lifecycle, MQTT bridge, camera/photo module,
  auth, REST API. ✅
- cloud_sync worker (mirrors up + command bus down). ✅
- Both firmware sketches (control + UI) with the full delivery/owner/alarm
  choreography, stepper safety, tamper arm/disarm. ✅ (compiles)
- Dashboard: all pages (auth, overview, OTP, events, GPS, camera, photos,
  diagnostics, settings). ✅
- Supabase schema + RLS. ✅
- Deploy config (systemd, mosquitto, mediamtx paths, env templates) + pinned
  requirements. ✅
- Everything non-secret is committed and verified in sync with the Pi.

**In progress / pending hardware (needs physical action, then verify):**
- **Flash the updated firmware to both ESP32s.** The current stepper/solenoid/
  alarm firmware is newer than anything flashed before — the boards need
  re-flashing with `config.h` filled in. **Assume not yet flashed; verify.**
- **Camera pipeline:** confirm both webcams enumerate as `/dev/video0` +
  `/dev/video2`, that `deploy/mediamtx/paths.yml` is appended to the live
  `mediamtx.yml`, and that WHEP playback actually renders in the dashboard (§9).
- **Physical wiring** per `connections.md`, incl. limit switches, and **enrolling
  the 2 owner fingerprints**.
- **Direction check:** if the drum turns the wrong way, swap `DIR_TO_DUMP` /
  `DIR_TO_HOME` in `control_node.ino`.
- **DRV8825 Vref** set to ~0.5 V (≈1.0 A/coil on 0.1 Ω-sense boards) — confirm
  against the motor's rating.
- Optional: grey-cloud the Vercel `app` DNS record to clear a Cloudflare "Proxy
  Detected" warning.

---

## 11. External services, APIs & credentials

| Service | Role | Where the secret lives |
|---------|------|------------------------|
| **Supabase** | Cloud mirror + command bus + dashboard Auth | secret (service) key in `~/parcel/cloud_sync/.env` on the Pi only; publishable/anon key in the dashboard bundle (safe) |
| **Vercel** | Hosts the dashboard | project env vars (in Vercel), custom domain |
| **Cloudflare Tunnel** | Public URL for the live camera (`cam.<domain>`) | remotely-managed connector **token** on the Pi |
| **Mosquitto** | MQTT broker | `/etc/mosquitto/passwd`, per-node creds in `~/parcel/secrets/` |
| **GitHub** | `github.com/sagar-aryan/parcel` | — |

**Never commit:** `firmware/*/config.h`, `backend/.env`, `cloud_sync/.env`,
`dashboard/.env`, `SUPABASE.MD`, `~/parcel/secrets/`, TLS keys, the Cloudflare
token. All are covered by `.gitignore`; templates (`*.example`) are committed.

---

## 12. Context for a new Claude Code session

- **You are the co-developer of this project.** The owner drives it incrementally
  and iterates on hardware behaviour in conversation before you implement. When
  behaviour is ambiguous, ask rather than assume — the owner explicitly values
  this (see the long Q&A that produced `docs/behavior.md`).
- **`docs/behavior.md` is the behaviour contract.** If you change firmware or the
  state machine, keep it and this file in sync.
- **The Pi is DHCP + mDNS (`parcel.local`), user `aryan`.** SSH from Windows uses
  PuTTY `plink`/`pscp`. It is occasionally powered off. Details in the private
  memory files, not the repo.
- **Files edited locally are `pscp`'d to the Pi** (the Pi's `~/parcel` is **not** a
  git clone — it's kept in sync by copying). After editing backend code, copy it
  up and restart the relevant systemd service. Always run the Pi↔repo diff if
  drift is suspected.
- **Secrets discipline is strict** — the owner has corrected on this before.
  Verify nothing secret is staged before any commit/push.
- **Two committed schemas** must stay consistent: `backend/schema.sql` (SQLite,
  authoritative) and `supabase/schema.sql` (Postgres mirror). The cloud mirror
  never receives OTP code hashes.
- **Immediate likely next task:** flashing the updated firmware and bringing up +
  verifying the camera pipeline. Neither is done; both need the owner's hardware.
- Recent git history: `main` @ `Add backend/requirements.txt` → `Add deploy/
  infra config` → `Add drum stepper + full delivery/owner choreography` → `Move UI
  node to ESP32 Dev Module` → initial commit.
```
