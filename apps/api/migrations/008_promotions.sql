-- Promotions and club prices from the chains' price-transparency files (Phase 10, docs/TRANSPARENCY_NOTES.md). PriceIL stays the
-- regular-price source; these tables only add promotions on top of it. No history: each day's PromoFull of a store replaces that
-- store's links, and definitions no store links to any more are deleted.

-- One row per DB store and the file its promotions came from (a chain's file store can feed two DB rows: PriceIL lists some branches
-- twice). The comparison reads published_at to refuse promotions from a file older than 36 h.
CREATE TABLE promo_source_files (
  chain_id      TEXT NOT NULL,
  -- DB store id (PriceIL)
  store_id      TEXT NOT NULL,
  -- the chain's own store number in the file name / Stores file
  file_store_id TEXT NOT NULL,
  file_name     TEXT NOT NULL,
  -- when the chain published the file (from its name), and when it was downloaded; ISO-8601
  published_at  TEXT NOT NULL,
  fetched_at    TEXT NOT NULL,
  -- sha-256 of the downloaded (compressed) bytes: an unchanged file is not parsed again
  hash          TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
  error         TEXT,
  -- counts of this file: promotions kept and skipped per reason (JSON object)
  stats         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(stats)),
  PRIMARY KEY (chain_id, store_id)
);

-- One row per chain-level promotion definition, keyed by a hash of its content (the same promotion at many branches is stored once;
-- Victory repeats PromotionID inside one file, so the id alone is not a key).
CREATE TABLE promotions (
  promo_key        TEXT PRIMARY KEY,
  chain_id         TEXT NOT NULL,
  promo_id         TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  -- '0' = all customers; otherwise the chain's club code from ClubID ('1' the chain's club, '2' its credit-card club)
  club_id          TEXT NOT NULL DEFAULT '0',
  -- the file's RewardType, and the engine rule it maps to
  reward_type      TEXT NOT NULL,
  rule             TEXT NOT NULL CHECK (rule IN ('bundle', 'percent', 'unit_price')),
  discounted_price REAL,
  discount_rate    REAL,
  min_qty          REAL,
  max_qty          REAL,
  min_purchase     REAL,
  max_applications INTEGER,
  starts_at        TEXT NOT NULL,
  ends_at          TEXT NOT NULL,
  -- the promotion-level fields as published (ClubID expression, AllowMultipleDiscounts, RedemptionLimit, ...), for diagnostics
  raw_conditions   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(raw_conditions)),
  CHECK (rule <> 'bundle' OR (min_qty IS NOT NULL AND min_qty >= 1 AND discounted_price IS NOT NULL AND discounted_price >= 0)),
  CHECK (rule <> 'percent' OR (discount_rate IS NOT NULL AND discount_rate > 0 AND discount_rate <= 100)),
  CHECK (rule <> 'unit_price' OR (discounted_price IS NOT NULL AND discounted_price >= 0))
);
CREATE INDEX promotions_ends_idx ON promotions (ends_at);

CREATE TABLE promotion_items (
  promo_key TEXT NOT NULL REFERENCES promotions (promo_key) ON DELETE CASCADE,
  barcode   TEXT NOT NULL,
  PRIMARY KEY (promo_key, barcode)
);
CREATE INDEX promotion_items_barcode_idx ON promotion_items (barcode);

CREATE TABLE promotion_stores (
  promo_key TEXT NOT NULL REFERENCES promotions (promo_key) ON DELETE CASCADE,
  -- DB store id
  store_id  TEXT NOT NULL,
  PRIMARY KEY (promo_key, store_id)
);
CREATE INDEX promotion_stores_store_idx ON promotion_stores (store_id);
