-- Stores whose location is unknown (the source gives no coordinates, address, city or postcode) are KEPT with NULL coordinates and
-- precision 'unknown', instead of being dropped or given made-up coordinates. The constraints make a half-located row impossible:
-- lat and lng are both NULL exactly when the precision is 'unknown'.

-- SQLite cannot alter NOT NULL / CHECK constraints, so rebuild the table (nothing references stores)
CREATE TABLE stores_new (
  id            TEXT PRIMARY KEY,
  chain_id      TEXT NOT NULL REFERENCES chains(id),
  name          TEXT NOT NULL,
  address       TEXT NOT NULL DEFAULT '',
  city          TEXT NOT NULL DEFAULT '',
  lat           REAL CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng           REAL CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  synced_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- exact   = coordinates delivered by the source
  -- address = geocoded from the street address
  -- city    = centre of the store's city (approximate)
  -- manual  = fixed by hand in store_location_overrides
  -- unknown = no location at all: lat/lng are NULL
  loc_precision TEXT NOT NULL DEFAULT 'exact' CHECK (loc_precision IN ('exact', 'address', 'city', 'manual', 'unknown')),
  -- normalized "street, city" used to cache address geocodes; NULL when the store has no usable street address
  address_key   TEXT,
  CHECK ((lat IS NULL) = (lng IS NULL)),
  CHECK ((loc_precision = 'unknown') = (lat IS NULL))
);
INSERT INTO stores_new (id, chain_id, name, address, city, lat, lng, synced_at, loc_precision, address_key)
  SELECT id, chain_id, name, address, city, lat, lng, synced_at, loc_precision, address_key FROM stores;
DROP TABLE stores;
ALTER TABLE stores_new RENAME TO stores;
CREATE INDEX stores_lat_lng_idx ON stores (lat, lng);
CREATE INDEX stores_chain_idx ON stores (chain_id);
CREATE INDEX stores_address_key_idx ON stores (address_key);
-- the stores with no location, by chain (the comparison asks for those of the chains in range)
CREATE INDEX stores_unlocated_idx ON stores (chain_id) WHERE loc_precision = 'unknown';
