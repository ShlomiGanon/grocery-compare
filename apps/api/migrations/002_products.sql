-- Stable product identity: opaque ids + per-chain mapping, with an FTS5 trigram index for Hebrew search.

CREATE TABLE products (
  id          TEXT PRIMARY KEY,                       -- "prd_<random>", minted once, never derived from a name
  gtin        TEXT UNIQUE,                            -- barcode when known
  name_he     TEXT NOT NULL,                          -- display name (first seen)
  brand       TEXT,
  category    TEXT NOT NULL,
  size_value  REAL,
  size_unit   TEXT CHECK (size_unit IN ('kg','l','unit')),
  is_weighted INTEGER NOT NULL DEFAULT 0 CHECK (is_weighted IN (0, 1)),
  match_key   TEXT,                                   -- normalised-name key, used only to match barcode-less items
  search_text TEXT NOT NULL,                          -- normalised name+brand (niqqud stripped, final letters folded)
  merged_into TEXT REFERENCES products(id),           -- redirect after a manual merge (old saved baskets keep working)
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX products_match_key_idx ON products (match_key) WHERE gtin IS NULL AND merged_into IS NULL;
CREATE INDEX products_category_idx ON products (category);

CREATE TABLE product_aliases (
  chain_id        TEXT NOT NULL,
  chain_item_code TEXT NOT NULL,
  product_id      TEXT NOT NULL REFERENCES products(id),
  chain_name      TEXT NOT NULL,                      -- latest name the chain used (renames just update this)
  first_seen      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (chain_id, chain_item_code)
);
CREATE INDEX product_aliases_product_idx ON product_aliases (product_id);

-- Full-text index over products.search_text. The trigram tokenizer gives substring / prefix matching
-- for Hebrew (no word segmentation needed). External-content table kept in sync by triggers.
CREATE VIRTUAL TABLE products_fts USING fts5(search_text, content='products', content_rowid='rowid', tokenize='trigram');

CREATE TRIGGER products_fts_ai AFTER INSERT ON products BEGIN
  INSERT INTO products_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
END;
CREATE TRIGGER products_fts_ad AFTER DELETE ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, search_text) VALUES ('delete', old.rowid, old.search_text);
END;
CREATE TRIGGER products_fts_au AFTER UPDATE OF search_text ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, search_text) VALUES ('delete', old.rowid, old.search_text);
  INSERT INTO products_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
END;
