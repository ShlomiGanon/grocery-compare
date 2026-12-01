-- Price cache (Phase 2). PriceIL returns per-item prices that do not depend on the rest of the basket (docs/PRICEIL_NOTES.md), so
-- prices are cached per (store, product). A comparison reads this table first; the provider is only asked for what is missing or stale.

CREATE TABLE price_cache (
  store_id   TEXT NOT NULL,
  product_id TEXT NOT NULL,
  -- shekels as the source gives them: per unit, or per 100 g for weighted products; NULL = the store does not carry the product
  price      REAL CHECK (price IS NULL OR price >= 0),
  -- exact = the store's own price for the barcode; name = matched by name (another barcode); borrowed = price of another branch of the
  -- chain; missing = the store does not carry it (price NULL)
  match_kind TEXT NOT NULL CHECK (match_kind IN ('exact', 'name', 'borrowed', 'missing')),
  -- the item the store actually sells (its barcode and name), for name matches and the store detail page
  item_code  TEXT,
  item_name  TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (store_id, product_id),
  CHECK ((match_kind = 'missing') = (price IS NULL))
);
CREATE INDEX price_cache_fetched_idx ON price_cache (fetched_at);
CREATE INDEX price_cache_product_idx ON price_cache (product_id);

-- Background fetches: one row per (store, set of products), at most PRICEIL_BATCH_SIZE products per row.
CREATE TABLE fetch_jobs (
  store_id    TEXT NOT NULL,
  -- hash of the sorted product ids of this batch
  basket_hash TEXT NOT NULL,
  product_ids TEXT NOT NULL CHECK (json_valid(product_ids) AND json_type(product_ids) = 'array'),
  -- lower runs first: expected user value (see apps/api/src/prices/refresher.ts)
  priority    REAL NOT NULL DEFAULT 100,
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  next_run_at TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (store_id, basket_hash)
);
CREATE INDEX fetch_jobs_due_idx ON fetch_jobs (status, next_run_at, priority);

-- What users compare (no user ids): products, place and radius. Drives the background refresh ("baskets compared in the last
-- 30 days", "radii users actually use"). Rows older than 30 days are deleted by the refresher.
CREATE TABLE compare_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_ids TEXT NOT NULL CHECK (json_valid(product_ids) AND json_type(product_ids) = 'array'),
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  radius_km   REAL NOT NULL,
  compared_at TEXT NOT NULL
);
CREATE INDEX compare_log_time_idx ON compare_log (compared_at);
