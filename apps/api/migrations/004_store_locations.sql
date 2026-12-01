-- Store location precision (exact | address | city | manual), address keys for geocode caching, manual overrides.

-- widen the precision CHECK: SQLite cannot alter a CHECK, so rebuild the table (nothing references stores)
CREATE TABLE stores_new (
  id            TEXT PRIMARY KEY,
  chain_id      TEXT NOT NULL REFERENCES chains(id),
  name          TEXT NOT NULL,
  address       TEXT NOT NULL DEFAULT '',
  city          TEXT NOT NULL DEFAULT '',
  lat           REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng           REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  synced_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- exact   = coordinates delivered by the source
  -- address = geocoded from the street address
  -- city    = centre of the store's city (approximate)
  -- manual  = fixed by hand in store_location_overrides
  loc_precision TEXT NOT NULL DEFAULT 'exact' CHECK (loc_precision IN ('exact', 'address', 'city', 'manual')),
  -- normalized "street, city" used to cache address geocodes; NULL when the store has no usable street address
  address_key   TEXT
);
INSERT INTO stores_new (id, chain_id, name, address, city, lat, lng, synced_at, loc_precision)
  SELECT id, chain_id, name, address, city, lat, lng, synced_at, loc_precision FROM stores;
DROP TABLE stores;
ALTER TABLE stores_new RENAME TO stores;
CREATE INDEX stores_lat_lng_idx ON stores (lat, lng);
CREATE INDEX stores_chain_idx ON stores (chain_id);
CREATE INDEX stores_address_key_idx ON stores (address_key);

-- which geocoder produced a cached result (nominatim | google)
ALTER TABLE geocode_cache ADD COLUMN source TEXT;

-- fix a bad geocode by hand: wins over every other source on every sync
CREATE TABLE store_location_overrides (
  store_id   TEXT PRIMARY KEY,
  lat        REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  note       TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
