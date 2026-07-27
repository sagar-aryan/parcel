-- ============================================================
-- Smart Parcel Locker — Supabase schema (cloud mirror + command bus)
-- Paste this whole file into the Supabase SQL Editor and click RUN.
-- ============================================================
-- Model: the Pi remains the source of truth. It PUSHES read-only mirrors
-- up here (events/gps/otp status/photos/settings/state) using the SECRET
-- key (which bypasses RLS). The dashboard READS those mirrors and WRITES
-- intents into `commands`; the Pi executes them and writes back a result.
-- OTP code hashes are never sent to the cloud.

create extension if not exists pgcrypto;

-- current device state (single row)
create table if not exists public.device_state (
  id         int primary key default 1,
  state      text not null default 'BOOT',
  mqtt       boolean default false,
  updated_at timestamptz not null default now(),
  constraint one_row check (id = 1)
);
insert into public.device_state (id, state) values (1, 'BOOT') on conflict do nothing;

create table if not exists public.events (
  id         bigint primary key,      -- mirrors local SQLite id
  type       text not null,
  state      text,
  detail     jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.gps (
  id          bigint primary key,
  lat         double precision,
  lng         double precision,
  accuracy    double precision,
  moved       boolean default false,
  recorded_at timestamptz not null default now()
);

create table if not exists public.otp (
  id          bigint primary key,
  code        text,        -- present only while the code is still usable
  courier     text,
  label       text,
  status      text,
  attempts    int default 0,
  created_at  timestamptz,
  expires_at  timestamptz,
  consumed_at timestamptz
);
-- `create table if not exists` does NOTHING when the table already exists, so a
-- column added to this file later never lands on a project created before it.
-- `code` was added so the dashboard can show a delivery code while it is still
-- usable; without this line an existing project keeps rejecting every otp mirror
-- write with PGRST204 "Could not find the 'code' column", and the OTP page stops
-- updating entirely. Stated explicitly so re-running this file repairs it.
alter table public.otp add column if not exists code text;

create table if not exists public.photos (
  id       bigint primary key,
  event_id bigint,
  path     text,
  bytes    bigint,
  camera   text,
  taken_at timestamptz,
  uploaded boolean default false
);

create table if not exists public.settings (
  key   text primary key,
  value text
);

-- command bus: dashboard inserts intents, Pi executes + fills result
create table if not exists public.commands (
  id           uuid primary key default gen_random_uuid(),
  type         text not null,   -- create_otp | verify_otp | unlock | clear_alarm | cancel_otp | set_setting | set_origin
  payload      jsonb default '{}'::jsonb,
  status       text not null default 'pending',  -- pending | done | error
  result       jsonb,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists idx_commands_pending on public.commands(status) where status = 'pending';

-- ---------------- Row Level Security ----------------
alter table public.device_state enable row level security;
alter table public.events       enable row level security;
alter table public.gps          enable row level security;
alter table public.otp          enable row level security;
alter table public.photos       enable row level security;
alter table public.settings     enable row level security;
alter table public.commands     enable row level security;

-- The logged-in owner (authenticated role) may READ all mirrors...
create policy "owner read state"    on public.device_state for select to authenticated using (true);
create policy "owner read events"   on public.events       for select to authenticated using (true);
create policy "owner read gps"      on public.gps          for select to authenticated using (true);
create policy "owner read otp"      on public.otp          for select to authenticated using (true);
create policy "owner read photos"   on public.photos       for select to authenticated using (true);
create policy "owner read settings" on public.settings     for select to authenticated using (true);
-- ...and create + read commands.
create policy "owner read commands"   on public.commands for select to authenticated using (true);
create policy "owner insert commands" on public.commands for insert to authenticated with check (true);

-- The Pi uses the SECRET key, which bypasses RLS entirely, so it can write
-- every table. `anon` (no login) gets nothing.

-- ---------------- Web Push subscriptions ----------------
-- The dashboard registers the browser here; the Pi (SECRET key) reads the rows
-- and delivers VAPID-signed alarm alerts. No third-party push account needed.
create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  user_id    uuid,
  user_agent text,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy "owner manage push subs" on public.push_subscriptions
  for all to authenticated using (true) with check (true);

-- ---------------- TURN credentials (live camera relay) ----------------
-- WebRTC media is UDP and cannot cross the Cloudflare tunnel, so viewing the
-- cameras away from the locker's own LAN needs a TURN relay. The Pi mints
-- short-lived credentials from the Cloudflare Realtime TURN API (the API token
-- never leaves the Pi) and parks them here for the dashboard to read.
create table if not exists public.turn_credentials (
  id          int primary key default 1,
  ice_servers jsonb not null,
  expires_at  timestamptz,
  updated_at  timestamptz not null default now(),
  constraint one_row_turn check (id = 1)
);
alter table public.turn_credentials enable row level security;
create policy "owner read turn" on public.turn_credentials
  for select to authenticated using (true);

-- ---------------- Storage: private photo bucket ----------------
-- The Pi uploads lid-open JPEGs to the private `parcel-photos` bucket with the
-- SECRET key. Let the logged-in owner (authenticated role) read them so the
-- dashboard can mint short-lived signed URLs. `anon` still gets nothing, and the
-- bucket is not public/listable — images are only reachable via signed URLs.
create policy "owner read parcel-photos"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'parcel-photos');
