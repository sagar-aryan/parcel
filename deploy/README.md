# Deployment / infra (Raspberry Pi)

The non-secret configuration that lives on the Pi but outside the app code, so a
rebuild is reproducible. Everything here is safe to version; **secrets are not**
(see the bottom of this file).

## Layout
| Repo path | Goes to (on the Pi) | What it is |
|-----------|---------------------|------------|
| `systemd/parcel-backend.service` | `/etc/systemd/system/` | FastAPI backend (uvicorn) |
| `systemd/parcel-cloud.service`   | `/etc/systemd/system/` | Supabase sync worker |
| `systemd/mediamtx.service`       | `/etc/systemd/system/` | MediaMTX camera server |
| `mosquitto/parcel.conf`          | `/etc/mosquitto/conf.d/` | Broker: loopback 1883 + TLS 8883, per-client auth + ACLs |
| `mediamtx/paths.yml`             | append to `~/parcel/mediamtx/mediamtx.yml` | `cam0`/`cam1` on-demand transcode paths |
| `env/backend.env.example`        | `~/parcel/backend/.env` | backend env template |
| `env/cloud_sync.env.example`     | `~/parcel/cloud_sync/.env` | cloud-sync env template |

## Install (fresh Pi)
1. App code: `git clone` this repo; create the venv at `~/parcel/backend/venv`
   and `pip install` the deps (fastapi, uvicorn[standard], paho-mqtt, aiosqlite,
   python-dotenv, bcrypt, pyjwt, httpx, python-multipart).
2. DB: `sqlite3 ~/parcel/data/locker.db < backend/schema.sql`.
3. Secrets: copy the two `.env` templates into place and fill them (below);
   generate the mosquitto passwd + TLS certs (below).
4. Config: copy the systemd units + `parcel.conf`; append `mediamtx/paths.yml`
   to the stock `mediamtx.yml`.
5. `sudo systemctl daemon-reload && sudo systemctl enable --now mosquitto
   parcel-backend parcel-cloud mediamtx cloudflared`.

## Secrets — NOT in this repo (recreate per host)
- `~/parcel/backend/.env`, `~/parcel/cloud_sync/.env` — from the `.example`s here.
- `~/parcel/secrets/` — MQTT client credentials + dashboard owner password.
- `/etc/mosquitto/passwd` (`mosquitto_passwd`) and `/etc/mosquitto/aclfile`.
- `/etc/mosquitto/certs/` — self-signed CA + server cert/key (SAN must include
  `DNS:parcel.local`); the CA is copied to `~/parcel/ca.crt` for the nodes.
- `firmware/*/config.h` — Wi-Fi + MQTT creds + CA (from `config.example.h`).
- Cloudflare tunnel token (remotely-managed connector).
