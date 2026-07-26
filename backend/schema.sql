-- Smart Parcel Locker — SQLite schema (local source of truth)
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT NOT NULL,
  role             TEXT NOT NULL DEFAULT 'owner',   -- owner / admin
  fingerprint_slot INTEGER UNIQUE,                  -- AS608 template id (1 or 2)
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Delivery OTPs. Never store plaintext; single-use, tied to one open->close cycle.
CREATE TABLE IF NOT EXISTS otp (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash   TEXT NOT NULL,
  code        TEXT,                                 -- plaintext ONLY while usable; wiped on use/expiry/cancel
  courier     TEXT,                                 -- amazon / flipkart / ...
  label       TEXT,                                 -- parcel description
  status      TEXT NOT NULL DEFAULT 'active',       -- active / used / expired / cancelled
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_otp_status ON otp(status);

-- State-machine transitions, unlocks, alarms, door + tamper events.
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL,                         -- state_change/otp/unlock/alarm/tamper/door/photo
  state      TEXT,                                  -- state machine state if relevant
  detail     TEXT,                                  -- JSON payload
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
CREATE INDEX IF NOT EXISTS idx_events_type    ON events(type);

-- GPS fixes + geofence breach flag (anti-move theft detection).
CREATE TABLE IF NOT EXISTS gps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  lat         REAL,
  lng         REAL,
  accuracy    REAL,
  moved       INTEGER NOT NULL DEFAULT 0,           -- 1 = outside geofence
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gps_time ON gps(recorded_at);

-- Photos stored as FILES on disk; only metadata here (never BLOBs).
CREATE TABLE IF NOT EXISTS photos (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
  path     TEXT NOT NULL,
  bytes    INTEGER NOT NULL DEFAULT 0,
  camera   TEXT,                                    -- cam0 / cam1
  taken_at TEXT NOT NULL DEFAULT (datetime('now')),
  uploaded INTEGER NOT NULL DEFAULT 0               -- mirrored to Supabase Storage?
);
CREATE INDEX IF NOT EXISTS idx_photos_taken ON photos(taken_at);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS system_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  level      TEXT NOT NULL DEFAULT 'info',
  source     TEXT,
  message    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_logs_created ON system_logs(created_at);

-- Defaults
INSERT OR IGNORE INTO settings(key,value) VALUES
 ('gps_origin_lat',       ''),
 ('gps_origin_lng',       ''),
 ('gps_geofence_radius_m','50'),
 ('door_open_timeout_s',  '120'),
 ('photo_interval_s',     '10'),
 ('storage_cap_gb',       '20'),
 ('tamper_enabled',       '1'),
 ('state',                'BOOT');
