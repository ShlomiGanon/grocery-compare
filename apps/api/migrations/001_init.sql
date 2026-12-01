-- SQLite schema. Portable choices (see README "Switching back to Postgres"):
--   * ids are TEXT generated in application code (uuid / prd_xxx)
--   * timestamps are ISO-8601 TEXT, booleans are INTEGER 0/1
--   * JSON lives in TEXT columns guarded by json_valid()

CREATE TABLE chains (
  id      TEXT PRIMARY KEY,
  name_he TEXT NOT NULL
);

-- Branches (synced from the price provider). Geo search = bounding box on (lat, lng) + exact haversine in code.
CREATE TABLE stores (
  id        TEXT PRIMARY KEY,                     -- "<chainId>:<providerStoreId>"
  chain_id  TEXT NOT NULL REFERENCES chains(id),
  name      TEXT NOT NULL,
  address   TEXT NOT NULL DEFAULT '',
  city      TEXT NOT NULL DEFAULT '',
  lat       REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng       REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX stores_lat_lng_idx ON stores (lat, lng);
CREATE INDEX stores_chain_idx ON stores (chain_id);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  is_anonymous  INTEGER NOT NULL DEFAULT 1 CHECK (is_anonymous IN (0, 1)),
  preferences   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(preferences)),
  -- hook for social login later (e.g. 'google' + subject id)
  auth_provider TEXT,
  auth_subject  TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (auth_provider, auth_subject)
);

CREATE TABLE baskets (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  items      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items) AND json_type(items) = 'array'),  -- [{productId, qty, nameHe}]
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX baskets_owner_idx ON baskets (owner_id, updated_at DESC);
