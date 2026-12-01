-- Repairs for data produced by logic that was wrong on the live PriceIL feed (Nov 2026). Forward-only, idempotent in effect.

-- 1. Pack sizes of multi-barcode PriceIL groups were taken from ONE member ("קוקה קולה" = 330 ml can, 12-pack, ... became "3.96 l",
--    and every name-matched 0.5 l bottle was then priced for 3.96 l). Forget them: the next search of the group stores a size only
--    when its members agree (groupSize), and the startup backfill now only fills single-barcode products.
UPDATE products SET size_value = NULL, size_unit = NULL
WHERE id IN (
  SELECT product_id FROM product_aliases
  WHERE chain_id = 'priceil' AND chain_item_code LIKE 'b:%'
  GROUP BY product_id HAVING COUNT(*) > 1
);

-- 2. City-name geocodes matched same-named STREETS in other towns ("אבן יהודה", "מעלות", "אריאל" -> Jerusalem; "כרכור" -> the Negev).
--    Official centres (CBS list) now place every known locality; the rest are geocoded again, settlements only.
DELETE FROM geocode_cache WHERE query LIKE 'city:%';

-- 3. Addresses cached as "not found" by the geocoder that could not see towns in Judea and Samaria (countrycodes=il) or was steered by a
--    ", ישראל" suffix: try each once more with the corrected geocoder (a result is still checked against the official city centre).
DELETE FROM geocode_cache WHERE query LIKE 'addr:%' AND found = 0;
