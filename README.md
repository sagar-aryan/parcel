# Smart Parcel Locker

A commercial-style smart parcel locker: OTP delivery, owner fingerprint unlock,
live camera, GPS anti-move theft detection, tamper detection, event logging, and
a web dashboard. Local-first (works offline) with a cloud plane for remote access.

## Architecture
- **Raspberry Pi 5** — source of truth: Mosquitto MQTT broker (TLS), SQLite,
  FastAPI backend + state machine, MediaMTX (camera), cloud sync worker.
- **ESP32 Dev Module** — UI node: keypad, AS608 fingerprint, NEO-8M GPS,
  ST7735 TFT, A3144 hall sensor, status LED.
- **ESP32 Dev Module** — control node: 4-ch relay (lock/buzzer/light/spare),
  DRV8825 stepper + 2 limit switches, MPU6050 tamper.
- The two ESP32s never talk directly — everything routes through the Pi over MQTT.
- **Supabase** — cloud mirror + command bus (bridges the NAT'd Pi to the dashboard).
- **Dashboard** — React + Vite, deploys to Vercel, talks only to Supabase.
- **Cloudflare Tunnel** — permanent public URL for the live camera (WebRTC).

## Layout
| Path | What |
|------|------|
| `info/` | Frozen subsystem design docs |
| `backend/` | FastAPI app (`app/`), SQLite schema, cloud sync worker |
| `dashboard/` | React + Vite + TS dashboard (Supabase) |
| `firmware/` | ESP32 sketches: `control_node/`, `ui_node/`, fingerprint enroll demo |
| `supabase/` | Cloud schema (`schema.sql`) |
| `TFT_eSPI-master/` | Vendored display library (tuned for this build) |

## Setup pointers
- Backend: `backend/README`-style notes in `info/`; runs as `parcel-backend` on the Pi.
- Dashboard: `cd dashboard && cp .env.example .env && npm install && npm run dev`
- Firmware: copy each `config.example.h` → `config.h`, fill WiFi + MQTT creds; see `firmware/README.md`.

## Secrets
`config.h`, `.env`, `SUPABASE.MD`, and `secrets/` are git-ignored. Never commit
MQTT passwords, the Supabase service key, or WiFi credentials.
