import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RegistryLearner } from '../catalog/learn';
import { KyselyProductRegistry } from '../catalog/kysely-registry';
import type { DbHandle } from '../db/database';
import { parsePrices } from '../prices/files/parse-prices';
import { isIssue, type PriceRecord } from '../prices/files/price-record';
import { PriceFileRepository } from '../prices/files/repo';
import { freshDb } from '../test/context';
import { evalOverlap } from './eval-overlap';

/**
 * The eval-basket regression check, CI level (docs/PHASE11_LAYER2_DESIGN.md, section 7): a registry learned from the four parser
 * fixtures and a chain_items sample of the eval baskets' items. Every eval barcode resolves to one product, and searching each eval
 * item's Hebrew name finds that product in the top 5. The measurement on real files is `pnpm prices:eval-overlap` (not in CI).
 */
const EVAL = JSON.parse(readFileSync(new URL('../../../../data/eval-baskets.json', import.meta.url), 'utf8')) as Array<{ items: Array<{ barcode: string; name: string }> }>;
const CHAINS = { shufersal: '7290027600007', rami_levy: '7290058140886', carrefour: '7290055700007', victory: '7290696200003' } as const;
const SAMPLE = 'eval-sample';
const NOW = new Date('2026-12-09T05:30:00Z');

let h: DbHandle;
let reg: KyselyProductRegistry;
const items = new Map<string, string>(); // eval barcode → the first name it is listed under

beforeAll(async () => {
  h = freshDb();
  reg = new KyselyProductRegistry(h.db);
  const repo = new PriceFileRepository(h.raw);
  h.raw.prepare("INSERT INTO chains (id, name_he) VALUES (?, 'sample')").run(SAMPLE);
  for (const [key, chainId] of Object.entries(CHAINS)) {
    h.raw.prepare("INSERT INTO chains (id, name_he) VALUES (?, 'x')").run(chainId);
    h.raw.prepare("INSERT INTO stores (id, chain_id, name, lat, lng) VALUES (?, ?, 'x', 32.1, 34.8)").run(`${key}-1`, chainId);
    const records: PriceRecord[] = [];
    for await (const p of parsePrices(new Uint8Array(readFileSync(new URL(`../prices/files/fixtures/${key}-pricefull.xml`, import.meta.url))))) if (!isIssue(p)) records.push(p);
    repo.applyFull(repo.startRun(chainId, 'full', NOW), { chainId, fileStoreId: '1', kind: 'PriceFull', fileName: key, publishedAt: NOW, hash: key, bytes: 1 }, [`${key}-1`], records, NOW);
  }
  for (const b of EVAL) for (const it of b.items) if (!items.has(it.barcode)) items.set(it.barcode, it.name);
  const ins = h.raw.prepare('INSERT INTO chain_items (chain_id, barcode, name, is_weighted, internal_code, first_seen, last_seen) VALUES (?, ?, ?, 0, 0, ?, ?)');
  for (const [barcode, name] of items) ins.run(SAMPLE, barcode, name, NOW.toISOString(), NOW.toISOString());
  const learner = new RegistryLearner(h.raw);
  for (const chainId of [...Object.values(CHAINS), SAMPLE]) learner.learnChain(chainId, NOW);
});
afterAll(() => h.close());

describe('eval baskets against a learned registry (Layer 2, section 7)', () => {
  it('every eval barcode resolves to exactly one product', () => {
    expect(items.size).toBe(122);
    const one = h.raw.prepare("SELECT count(DISTINCT product_id) FROM product_aliases WHERE chain_id = ? AND chain_item_code = ?").pluck();
    const missing = [...items.keys()].filter((b) => one.get(SAMPLE, b) !== 1);
    expect(missing).toEqual([]);
  });

  it("searching each eval item's Hebrew name finds its product in the top 5", async () => {
    const product = h.raw.prepare('SELECT product_id FROM product_aliases WHERE chain_id = ? AND chain_item_code = ?').pluck();
    const misses: string[] = [];
    for (const [barcode, name] of items) {
      const hits = (await reg.search(name, 5)).map((p) => p.id);
      if (!hits.includes(product.get(SAMPLE, barcode) as string)) misses.push(`${barcode} ${name}`);
    }
    expect(misses).toEqual([]);
  });

  it("the measurement: shelf overlap of each chain's median store, and search recall over the eval items the registry knows", async () => {
    // a sample chain with three stores holding 100 %, 80 % and 40 % of the eval barcodes: the median store has 80 %
    h.raw.prepare("INSERT INTO stores (id, chain_id, name, lat, lng) VALUES ('e1', ?, 'x', 32.1, 34.8), ('e2', ?, 'x', 32.1, 34.8), ('e3', ?, 'x', 32.1, 34.8)").run(SAMPLE, SAMPLE, SAMPLE);
    const repo = new PriceFileRepository(h.raw);
    const codes = [...items.keys()];
    const rec = (b: string) => ({ barcode: b, price: 5, isWeighted: false, internalCode: false, name: items.get(b)!, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
    const take = (share: number) => codes.slice(0, Math.round(codes.length * share)).map(rec);
    for (const [id, share] of [['e1', 1], ['e2', 0.8], ['e3', 0.4]] as const)
      repo.applyFull(repo.startRun(SAMPLE, 'full', NOW), { chainId: SAMPLE, fileStoreId: id, kind: 'PriceFull', fileName: id, publishedAt: NOW, hash: id, bytes: 1 }, [id], take(share), NOW);
    const evalItems = [...items].map(([barcode, name]) => ({ barcode, name }));
    const r = await evalOverlap(h.raw, reg, evalItems);
    expect(r.chains.find((c) => c.chainId === SAMPLE)).toMatchObject({ stores: 3, medianStore: 'e2' });
    expect(r.chains.find((c) => c.chainId === SAMPLE)!.shelf).toBeCloseTo(0.8, 2);
    expect(r.search).toMatchObject({ items: 122, known: 122, found: 122, recall: 1 });
    expect(r.ok).toBe(false); // the fixture chains hold none of the eval barcodes
  });

  it('the fixtures were learned too: their barcodes are products, their internal codes are per chain', () => {
    const perChain = h.raw.prepare("SELECT chain_id, count(*) AS n FROM product_aliases WHERE chain_id <> ? GROUP BY chain_id ORDER BY chain_id").all(SAMPLE) as Array<{ chain_id: string; n: number }>;
    expect(perChain.map((r) => r.chain_id).sort()).toEqual(Object.values(CHAINS).sort());
    expect(perChain.every((r) => r.n > 0)).toBe(true);
  });
});
