# CHECKLIST — remaining steps

Everything on the software side is built, deployed and verified. What is left is
listed below, newest work first. Tick items off as you go.

Last updated: 2026-07-26

---

## ✅ Already done — no action needed

| Item | Status |
|------|--------|
| Dashboard redesign (mobile-first, bottom nav, sidebar on desktop) | deployed to Vercel |
| PWA: manifest, icons, service worker, install banner | deployed |
| Photos → private Supabase Storage + gallery | working (verified: signed URL returned a real JPEG) |
| Supabase tables (`push_subscriptions`, `turn_credentials`, storage policy) | you ran the SQL — verified live |
| Vercel env vars (`VITE_CAMERA_BASE`, `VITE_VAPID_PUBLIC_KEY`) | you set them + redeployed |
| Push notification backend (pywebpush + VAPID key on the Pi) | deployed, `parcel-cloud` running |
| Camera startup latency (always-on encoders, 1s keyframes) | deployed — measured ~62% of one core of four |
| ExpressTURN credentials on the Pi + published to Supabase | deployed, **relay verified working** |

---

## 1. Verify the Vercel redeploy actually took  ⏱️ 30 seconds

Vite bakes `VITE_*` values in at **build** time, so the env vars only apply to
builds made *after* you saved them.

Open the dashboard and check two pages:

| Page | ✅ Correct | ❌ Needs another redeploy |
|------|-----------|---------------------------|
| **More** | "Alarm notifications — Get alerted when an alarm fires", **Turn on** button is clickable | "Not configured yet (VAPID key missing)", button greyed out |
| **Camera** | Two video tiles appear | "Live stream not configured" |

If either shows the ❌ text: **Vercel → Deployments → ⋯ on the newest → Redeploy**.

---

## 2. Turn on alarm notifications  ⏱️ 1 minute

1. Open the dashboard → **More**
2. **Alarm notifications** → **Turn on**
3. Accept the browser permission prompt

> **On iPhone this only works after installing to the home screen.** Safari does
> not offer web push in a normal tab. Use Share → *Add to Home Screen*, open the
> app from the icon, then turn notifications on.

**To test it fires:** trigger an alarm (easiest is 4 wrong OTP entries on the
keypad, which raises the lockout alarm), then clear it from the dashboard.
You should get a phone notification reading `🚨 Parcel Locker alarm`.

---

## 3. Test remote camera viewing  ⏱️ 2 minutes

This is the one that needed the TURN relay.

1. On your phone, **turn WiFi off** (mobile data only) — this is essential, it
   works on home WiFi either way and proves nothing
2. Open the dashboard → **Camera**
3. Both tiles should go **LIVE** within a few seconds

**If it stays on "connecting…" / "reconnecting…":** tell me and I will switch
MediaMTX to force relay-only mode. Jio uses CGNAT, so there is a chance the Pi
also needs to relay its own side rather than relying on its public candidate.

---

## 4. Enable tamper detection  ⏱️ 30 seconds — **do before real use**

Currently **disabled** (`tamper_enabled = 0`). I switched it off during bench
testing because the MPU6050 baseline was stale and it alarmed constantly.

1. Mount the MPU6050 in its **final** position in the locker
2. Dashboard → **More → Settings** → set `tamper_enabled` to `1` → **Save**

Until this is done the locker will not detect being shaken or pried.

---

## 5. Set the GPS geofence origin  🛰️ needs to go outside

The GPS module has recorded **0 fixes ever** — the wiring is confirmed good
(clean NMEA data, checksum errors zero), it simply has never had sky view.

1. Take the locker (or just the NEO-M8N) **outdoors**
2. Wait for a satellite lock — the **GPS** page will show a latitude/longitude
3. Press **"Set origin to latest fix"**

Until this is done the anti-move theft detection is inactive. The geofence
radius is already set to 50 m.

---

## 6. Full end-to-end run  📦 the real test

Every part is proven individually, but the whole chain has not been run
start-to-finish since the stepper fix. Do one complete delivery:

- [ ] Dashboard → **OTP** → create a code
- [ ] Enter that code on the **keypad**
- [ ] Relay fires, door opens (**light comes on**)
- [ ] Place a parcel — photos capture every 10s while open
- [ ] Close the door
- [ ] **Drum rotates and returns home** — this is the part to watch
- [ ] Dashboard shows state back at **READY**, no alarm
- [ ] **Activity → Photos** shows the captured images

**Watch for:** the events log should show
`stepper {"action":"deliver_cycle","result":"done"}` — **not** `"stall"`.
If it stalls, the drum did not reach its limit switch and I need the log.

---

## Notes

- **`dashboard/expresstun.md` holds live TURN credentials.** I added it to
  `.gitignore` and confirmed it was never committed — keep it that way.
- The Cloudflare tunnel token sits in plain text in the systemd unit on the Pi.
  Not a new exposure, but rotate it if you want to be strict.
- Free-plan TURN bandwidth is 1000 GB/month. Relay traffic is only used when
  you are **away** from home WiFi; on the LAN it costs nothing.
