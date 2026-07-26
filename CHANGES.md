# CHANGES — Smart Parcel Locker

Log of changes made to the codebase with rationale.

---

## 2026-07-26 — Fix photo capture broken by always-on encoders

### Problem

After switching MediaMTX to always-on encoders (`runOnInit`) earlier the same
day, every photo capture began failing: new `photos` rows were written with
`bytes = 0` and no image behind them, so the dashboard gallery stopped growing.

**Root cause — a regression introduced by that change.** A USB webcam allows
only one capturing reader. With `runOnDemand` the encoder only held the device
while somebody was watching, so `capture_all()` could usually open it. With
`runOnInit` the encoders hold `/dev/video0` and `/dev/video2` permanently, and
the capture ffmpeg gets `Device or resource busy`.

Confirmed directly on the Pi:

```
fuser /dev/video0  ->  ffmpeg (pid 2410)
ffmpeg -f v4l2 -i /dev/video0 ...  ->  "Device or resource busy"   FAILED
ffmpeg -i rtsp://localhost:8554/cam0 ...  ->  19134 bytes          OK
```

### Changes made

#### `backend/app/camera.py`

Photos are now grabbed from the already-running MediaMTX stream instead of the
capture device:

- new `_grab_from_stream(name, out)` reads one frame from
  `rtsp://127.0.0.1:8554/<cam>` (base overridable via `RTSP_BASE`);
- `_ffmpeg_grab(device, out)` is retained as a **fallback** for when MediaMTX
  is not running, so capture still works if the media server is stopped;
- `capture_all()` tries the stream first, then the device;
- both paths share `_run_ffmpeg()`, which now also rejects zero-byte outputs
  and kills a hung ffmpeg rather than leaving it holding a handle.

**Resolution improved as a side effect.** The old code asked for 1920x1080 from
the device, but the webcam silently negotiated down — captured files were
actually **640x480**. Frames taken from the stream are **1280x720**.

#### `dashboard/src/pages/Activity.tsx`, `components/useLive.ts`

The Photos tab only ever requested the newest 60 rows, so older images were
unreachable once the archive grew past that. Added a **Load more** control;
`useLive` gained an optional `deps` argument so the fetch re-runs when the
limit changes.

### Backfill

~700 images pre-dated the Storage upload feature and were mirrored with
`uploaded = false`, so they were never viewable. The photo cursor was rewound
to 0 to re-run every real file through the uploader (uploads are idempotent via
`x-upsert`).

### What was NOT changed

- MediaMTX stays on always-on encoders — the startup-latency win is kept.
- Photo cadence, storage cap janitor, and the `photos` schema are untouched.
- No firmware, state machine, or MQTT changes.

---

## 2026-07-26 — Dashboard redesign, PWA + push notifications, video resilience

### Problem

1. The dashboard was desktop-shaped and unusable on a phone: the sidebar
   collapsed to a 64px rail at <820px and `styles.css` hid the link labels
   (`.nav a span { display: none }`) — but there were no icons, so the mobile
   nav rendered as a **blank strip**.
2. It was not a PWA in any sense: no manifest, no service worker, no icons, no
   `theme-color`. It could not be installed and gave no alerts.
3. Live video was slow to start and dropped out with no recovery — the player
   had no reconnect path at all.

### Changes made

#### 1. Design system — `dashboard/src/styles.css` (rewritten)

Switched from the dark palette to a light, mobile-first system matching the
supplied reference: `#F4F5F7` page / white cards, single blue accent
(`#2563EB`), 16px card radius, 999px pills, `0 1px 4px rgba(0,0,0,.08)` shadow.
Class vocabulary (`.card`, `.btn`, `.pill`, `.stat`, `.grid`) was deliberately
kept so untouched pages inherit the new look without edits.

Layout is now **bottom nav on mobile, sidebar from 860px up**, with
`env(safe-area-inset-bottom)` handling for notched phones.

#### 2. Navigation — 8 routes condensed to 5 primary destinations

| Slot | Route | Notes |
|------|-------|-------|
| Home | `/` | redesigned hero + tiles + recent activity |
| Camera | `/camera` | both WHEP players |
| OTP | `/otp` | renamed "Access codes" in UI |
| Activity | `/activity` | **Events + Photos merged** into one tabbed page |
| More | `/more` | GPS, Diagnostics, Settings, alerts toggle, sign out |

`/events` and `/photos` now redirect to `/activity`. `Events.tsx` and
`Photos.tsx` were deleted (superseded by `Activity.tsx`).

#### 3. PWA — installable, with app icons

- `vite-plugin-pwa` in `injectManifest` mode (custom SW required for push).
- `src/sw.ts`: precaches the app shell (21 entries) + Web Push handlers.
- Icons generated as real PNGs (192/512, plus maskable variants, apple-touch
  and favicon) by a dependency-free Node script — no image library needed.
- `index.html`: `theme-color`, `apple-touch-icon`, iOS standalone meta,
  `viewport-fit=cover`.
- `InstallBanner.tsx` reproduces the reference's install prompt, and falls back
  to "Share → Add to Home Screen" instructions on iOS (which never fires
  `beforeinstallprompt`).

#### 4. Push notifications for alarms

The **Pi is the sender** — no third-party push service and no Edge Function to
deploy, which keeps the whole path first-party and removes a moving part.

- `supabase/schema.sql`: new `push_subscriptions` table + RLS.
- `dashboard/src/push.ts`: subscribe/unsubscribe, stores the subscription.
- `backend/cloud_sync.py`: `notify_alarms()` sends a VAPID-signed Web Push for
  each new `alarm` event, prunes dead subscriptions on 404/410, and skips
  alarms older than 15 minutes so a backlog is never replayed as a spam burst.
  Failures are logged and swallowed — push can never disrupt cloud sync.

#### 5. Video resilience — `dashboard/src/pages/Camera.tsx`

| Issue | Fix |
|-------|-----|
| No recovery from a dropped stream | Exponential-backoff auto-reconnect (1→10s) |
| Silent freeze (connected, no frames) | `getStats()` watchdog restarts after ~8s of zero `bytesReceived` |
| Dead after backgrounding on mobile | Reconnect on `visibilitychange` + `online` |
| Slow negotiation | Dropped the unused audio transceiver; `iceCandidatePoolSize: 4` |
| No way to recover manually | Retry button on the tile |

#### 6. Build performance

`manualChunks` splits react and supabase vendors. The app chunk is now **40 kB
(was a 401 kB monolith)**, so an app change no longer invalidates the whole
cached bundle.

### What was NOT changed

- All firmware (control node, UI node) — untouched.
- Backend state machine, MQTT bridge, OTP logic, camera capture — untouched.
- `cloud_sync.py` sync loop, cursors and photo upload — only the alarm-push
  hook was added.
- Supabase mirror tables and the command bus — unchanged.

### Deployment steps

1. **Supabase SQL editor** — run the `push_subscriptions` block from
   `supabase/schema.sql`.
2. **Vercel env vars** (then redeploy — Vite bakes these at build time):
   - `VITE_CAMERA_BASE` = `https://cam.fuckinghell.xyz`
   - `VITE_VAPID_PUBLIC_KEY` = the public VAPID key
3. **Pi** (needs it online):
   ```bash
   ~/parcel/venv/bin/pip install pywebpush
   # add VAPID_PRIVATE_KEY=... to ~/parcel/cloud_sync/.env
   sudo systemctl restart parcel-cloud
   ```

### Still outstanding (needs the Pi online)

MediaMTX start-up latency: paths use `runOnDemand`, so ffmpeg is spawned per
viewer. Since `stream_active` is now always 1, switching to a persistent
encoder (or `-c:v copy` if the webcams expose H264 natively) would remove the
multi-second first-frame delay.

---

## 2026-07-24 — Fix stepper stall during deliver_cycle (drum return)

### Problem

After a successful OTP delivery (door opened, parcel placed, door closed), the
drum's `deliver_cycle` was reporting a `stepper_stall` alarm. The drum was
physically capable of moving, but the firmware declared a stall before the limit
switch was reached.

**Root cause:** The `STEP_MAX_STEPS` safety backstop in the control node firmware
was set to **40,000 microsteps** (~6.25 full motor revolutions at 1/32
microstepping on a NEMA 17). However, the actual drum travel from HOME (GPIO32
limit switch) to DUMP (GPIO33 limit switch) requires approximately **17 full
motor revolutions** (~108,800 microsteps) due to the belt/gear reduction between
the motor and the drum. The motor was hitting the 40k cap long before reaching
the target limit switch, causing a false stall report.

### Timeline from logs

```
2:18:51 PM  door closed → state LOCKING → deliver_cycle commanded
2:19:15 PM  (24 seconds later) stepper_stall alarm
```

24 seconds = 40,000 steps × 600μs/step = exactly the time to exhaust
`STEP_MAX_STEPS` at the configured step pulse rate.

### Changes made

#### 1. `firmware/control_node/control_node.ino`

| Setting | Before | After | Rationale |
|---------|--------|-------|-----------|
| `STEP_MAX_STEPS` | 40,000 (~6.25 rev) | 150,000 (~23 rev) | The drum needs ~17 rev; 23 rev gives ~35% margin for the dead-switch backstop. Normal stops are always by the limit switch — this cap only fires if a switch is genuinely dead. |
| `mqtt.setKeepAlive()` | 45 s | 120 s | A deliver_cycle can now block for up to ~90 s per leg. The keepalive must exceed the worst-case blocking time so the MQTT connection isn't dropped mid-move. |

**No other firmware logic was changed.** The stepper movement is still entirely
terminated by the limit switches (GPIO32 HOME, GPIO33 DUMP) via hardware
interrupt + redundant poll. The step count is purely a dead-switch safety net.

#### 2. `backend/app/state_machine.py`

| Setting | Before | After | Rationale |
|---------|--------|-------|-----------|
| `stepper_timeout_s` default | 30 s | 180 s | A `deliver_cycle` does two full legs (HOME→DUMP + DUMP→HOME) plus a 5 s hold. At ~68 s per leg, the full cycle is ~141 s. The old 30 s timeout would have fired mid-cycle (though in this incident the control node's step-count cap triggered first). 180 s gives comfortable margin. |

This is the code-level default; the setting can still be overridden via the
SQLite `settings` table or the dashboard Settings page.

#### 3. Documentation updates

- **`HANDOFF.md`**: Updated `stepper_timeout_s=30` → `180` in the settings
  table, and corrected the stale "time (8 s) + step-count cap" description to
  "generous step-count cap" (there was never a time limit in the firmware; only
  the step count backstop).
- **`docs/behavior.md`**: Same corrections — `stepper_timeout_s=30` → `180`,
  removed stale "8 s" time reference.
- **`BEHAVIOUR.md`**: Updated the plain-English drum sensor description to
  say "generous safety limit" instead of "about 8 seconds".

### What was NOT changed

- The stepper movement logic itself — still purely switch-terminated.
- Limit switch pin assignments (GPIO32 HOME, GPIO33 DUMP) — unchanged.
- Interrupt handlers (`isrHome`, `isrDump`) — unchanged.
- `moveToSwitch()` logic — unchanged (interrupt flag + poll + step backstop).
- All other firmware: solenoid, relay, buzzer, tamper, MPU, WiFi — untouched.
- Backend state machine logic, OTP, MQTT bridge — untouched (only the default
  timeout value changed).
- Dashboard, cloud_sync, Supabase schema — untouched.

### Deployment steps

1. **Re-flash the control node** (COM13):
   ```bash
   arduino-cli compile --fqbn esp32:esp32:esp32 firmware/control_node
   arduino-cli upload  --fqbn esp32:esp32:esp32 -p COM13 firmware/control_node
   ```
2. **Copy updated backend to the Pi** and restart:
   ```bash
   pscp backend/app/state_machine.py aryan@parcel.local:~/parcel/backend/app/
   ssh aryan@parcel.local "sudo systemctl restart parcel-backend"
   ```
3. **Test:** Create a test OTP, enter it, open the door, close it, and verify
   the drum completes the full deliver_cycle (HOME→DUMP→HOME) without stalling.
   The stepper result should be `done`, not `stall`.

### Verification

After deployment, confirm in the dashboard Events log:
- `stepper` event with `{"action":"deliver_cycle","result":"done"}` (not `stall`)
- State transitions: `LOCKING` → `COMPLETE` → `READY` (no `ALARM`)

---

## 2026-07-24 — Continuous camera streaming & Persistent cloud sync

### Problem
1. The user requested that the camera streams remain active continuously, rather than only turning on when the door is opened or during an alarm.
2. The user noted that the cloud sync was establishing connections "again and again" between the system and the dashboard, causing high latency, and requested a more real-time and responsive sync mechanism.

### Changes made

#### 1. `backend/app/camera.py`
Modified `stop_stream(reason)` to set `stream_active = 1` instead of `0`. This keeps the WHEP MediaMTX stream persistently active in the dashboard player without modifying the photo-capture logic (which continues to trigger only during `capture_all()` events).

#### 2. `backend/cloud_sync.py`
Replaced all individual stateless `httpx.post()`, `httpx.get()`, and `httpx.patch()` calls with a globally instantiated `client = httpx.Client()`. This enables connection pooling and HTTP keep-alive, meaning the script now reuses a single persistent TLS connection for the 0.5s polling loop instead of opening a new TCP socket every cycle. This eliminates handshake overhead and makes dashboard interactions nearly instantaneous.

#### 3. Documentation
Updated `docs/behavior.md`, `BEHAVIOUR.md`, and `CHANGES.md` to reflect that the stream is now continuous and that `cloud_sync.py` uses persistent connections.
