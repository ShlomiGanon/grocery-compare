-- PriceIL support: approximate store locations, sync bookkeeping, geocode cache.

-- 'exact' = coordinates delivered by the source; 'city' = city centre geocoded by us (approximate).
ALTER TABLE stores ADD COLUMN loc_precision TEXT NOT NULL DEFAULT 'exact' CHECK (loc_precision IN ('exact', 'city'));

-- key/value bookkeeping (e.g. when branches were last synced)
CREATE TABLE sync_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- geocoding results (also negative ones, so a city that cannot be found is not retried on every sync)
CREATE TABLE geocode_cache (
  query      TEXT PRIMARY KEY,
  lat        REAL,
  lng        REAL,
  found      INTEGER NOT NULL CHECK (found IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
