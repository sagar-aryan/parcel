# Parcel Locker — Dashboard

React + Vite + TypeScript admin dashboard. Talks to the Pi FastAPI backend today;
will point at Supabase for the public Vercel deployment once the cloud plane exists.

## Pages
Home · OTP · Live Camera · GPS · Events · Photos · Diagnostics · Settings

## Dev
```bash
cd dashboard
cp .env.example .env      # set VITE_API_BASE (default: http://10.22.235.182:8000)
npm install
npm run dev               # http://localhost:5173
```
Login with the owner credentials from the Pi (`~/parcel/secrets/dashboard_owner.txt`).

The backend must be reachable from your machine (it now binds `0.0.0.0:8000` on the
LAN) and CORS is open for dev.

## Build
```bash
npm run build             # type-checks + produces dist/
npm run preview
```

## Deploy (later)
Deploys to Vercel. For production, `VITE_API_BASE` becomes the Supabase/tunnel URL,
and `VITE_CAMERA_BASE` the MediaMTX WHEP endpoint. Until then it runs against the Pi
on the LAN.
