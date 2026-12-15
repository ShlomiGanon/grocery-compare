import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../../db/database';
import { freshDb } from '../../test/context';
import { CAPABILITIES, type ChainAdapter, type ChainKey, type FileKind, type RemoteFile } from '../../transparency/adapters';
import { PriceFileIngest, type Targets } from './ingest';
import { PriceFileRepository } from './repo';

const VIC = '7290696200003';
const RAMI = '7290058140886';
const EVAL = ['7290000000001', '7290000000002', '7290000000003', '7290000000004'];

/** a PriceFull / Price file as the chains publish it (gzip XML) */
function xml(items: Array<[string, number]>) {
  const body = items.map(([code, price]) => `<Item><ItemCode>${code}</ItemCode><ItemType>1</ItemType><ItemName>פריט ${code}</ItemName><ItemPrice>${price}</ItemPrice><bIsWeighted>0</bIsWeighted><PriceUpdateTime>2026-12-08T10:00:00.000</PriceUpdateTime></Item>`).join('');
  return new Uint8Array(gzipSync(`<?xml version="1.0" encoding="utf-8"?><Root><Items>${body}</Items></Root>`));
}
const basket = (price = 10): Array<[string, number]> => [...EVAL.map((c, i): [string, number] => [c, price + i]), ['7290000000099', 99]];

interface Published {
  kind: FileKind;
  store: string;
  at: string;
  bytes?: Uint8Array;
  fails?: boolean;
}

/** a fake portal for one chain: the files it publishes, what was downloaded, and switches to break it */
function portal(key: ChainKey, chainId: string) {
  const files: Published[] = [];
  const downloads: string[] = [];
  const s = { listFails: false };
  const name = (p: Published) => `${p.kind}${chainId}-001-${p.store.padStart(3, '0')}-${p.at.replace(/\D/g, '').slice(0, 12)}.gz`;
  const adapter: ChainAdapter = {
    key,
    chainId,
    capabilities: CAPABILITIES[key],
    async listFiles(kind, ids = [], opts) {
      if (s.listFails) throw new Error('HTTP 503 from portal');
      const mine = files.filter((f) => f.kind === kind && ids.includes(f.store)).map((f): RemoteFile => ({ chainId, kind, name: name(f), url: name(f), fileStoreId: f.store, publishedAt: new Date(f.at) }));
      if (opts?.since) return mine.filter((f) => f.publishedAt > opts.since!).sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
      const newest = new Map<string, RemoteFile>();
      for (const f of mine) if (!newest.has(f.fileStoreId!) || f.publishedAt > newest.get(f.fileStoreId!)!.publishedAt) newest.set(f.fileStoreId!, f);
      return [...newest.values()];
    },
    async download(f) {
      downloads.push(f.name);
      const p = files.find((x) => name(x) === f.name)!;
      if (p.fails) throw new Error('HTTP 500');
      return p.bytes!;
    },
  };
  return { adapter, files, downloads, s, publish: (p: Published) => files.push(p) };
}

let h: DbHandle;
let repo: PriceFileRepository;
let now: Date;
let vic: ReturnType<typeof portal>;
let rami: ReturnType<typeof portal>;
const targets = async (): Promise<Targets> =>
  new Map([
    [VIC, new Map([['75', ['v75']]])],
    [RAMI, new Map([['39', ['r39', 'r39b']]])],
  ]);
const ingest = () => new PriceFileIngest({ repo, adapters: [vic.adapter, rami.adapter], targets, evalBarcodes: EVAL, now: () => now });
const prices = (storeId: string) => Object.fromEntries((h.raw.prepare('SELECT barcode, price FROM store_prices WHERE store_id = ?').all(storeId) as Array<{ barcode: string; price: number }>).map((r) => [r.barcode, r.price]));
const files = () => h.raw.prepare('SELECT file_name, status, reason FROM source_files ORDER BY id').all() as Array<{ file_name: string; status: string; reason: string | null }>;

beforeEach(() => {
  h = freshDb();
  h.raw.exec(`
    INSERT INTO chains(id, name_he) VALUES ('${VIC}', 'ויקטורי'), ('${RAMI}', 'רמי לוי');
    INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('v75', '${VIC}', 'א', 32.1, 34.8), ('r39', '${RAMI}', 'ב', 32.1, 34.8), ('r39b', '${RAMI}', 'ב (כפול)', 32.1, 34.8);
  `);
  repo = new PriceFileRepository(h.raw);
  now = new Date('2026-12-09T05:30:00Z');
  vic = portal('victory', VIC);
  rami = portal('rami_levy', RAMI);
  vic.publish({ kind: 'PriceFull', store: '75', at: '2026-12-09T03:15:00Z', bytes: xml(basket(10)) });
  rami.publish({ kind: 'PriceFull', store: '39', at: '2026-12-09T02:00:00Z', bytes: xml(basket(11)) });
});
afterEach(() => h.close());

describe('the daily full pass', () => {
  it('applies each branch to every DB store it feeds, then skips an unchanged file by its hash', async () => {
    const [v, r] = await ingest().runFull();
    expect([v.applied, r.applied]).toEqual([1, 1]);
    expect(prices('v75')['7290000000001']).toBe(10);
    expect(prices('r39b')).toEqual(prices('r39'));

    now = new Date('2026-12-10T05:30:00Z');
    vic.publish({ kind: 'PriceFull', store: '75', at: '2026-12-10T03:15:00Z', bytes: xml(basket(10)) }); // same content, new name
    const [v2] = await ingest().runFull();
    expect(v2).toMatchObject({ applied: 0, unchanged: 1 });
    expect(files().at(-2)).toMatchObject({ status: 'unchanged' });
  });

  it('rejects a file that fails a check and keeps the store on its last good rows', async () => {
    await ingest().runFull();
    now = new Date('2026-12-10T05:30:00Z');
    vic.publish({ kind: 'PriceFull', store: '75', at: '2026-12-10T03:15:00Z', bytes: xml([['7290000000001', 10]]) }); // 1 item of 5: F2
    const [v] = await ingest().runFull();
    expect(v).toMatchObject({ applied: 0, rejected: 1 });
    expect(files().find((f) => f.file_name.includes('20261210'))).toMatchObject({ status: 'rejected', reason: 'F2' });
    expect(Object.keys(prices('v75'))).toHaveLength(5);
  });

  it('a failed download or file list leaves the rows; a chain whose list fails is not fresh (C1) and stays on PriceIL', async () => {
    rami.s.listFails = true;
    vic.files[0].fails = true;
    const [v, r] = await ingest().runFull();
    expect(v).toMatchObject({ failed: 1, error: null });
    expect(r).toMatchObject({ failed: 1, error: 'HTTP 503 from portal' });
    expect(r.chain).toMatchObject({ servedFrom: 'priceil' });
    expect(r.chain!.reason).toContain('C1');
    expect(prices('v75')).toEqual({});
  });

  it('a chain moves to files only after the agreement check (C6) and two consecutive green passes, and back on the first failing check', async () => {
    const day = (d: number) => {
      now = new Date(`2026-12-${String(9 + d).padStart(2, '0')}T05:30:00Z`);
      vic.publish({ kind: 'PriceFull', store: '75', at: `2026-12-${String(9 + d).padStart(2, '0')}T03:15:00Z`, bytes: xml(basket(10 + d / 100)) });
    };
    const vicSource = () => repo.chainSourceOf(VIC);
    await ingest().runFull();
    expect(vicSource()).toMatchObject({ servedFrom: 'priceil', reason: 'agreement-pending' });

    // a green pass before the agreement counts toward the streak, but the chain cannot leave PriceIL without C6
    expect(vicSource().passStreak).toBe(1);
    // the owner ran the agreement check and it passed (C6, never scheduled)
    repo.setChainSource(VIC, { ...vicSource(), agreementPassedAt: '2026-12-09T09:00:00Z' }, now);
    day(1);
    await ingest().runFull();
    expect(vicSource()).toMatchObject({ servedFrom: 'files', reason: null, passStreak: 2 });

    day(2);
    vic.s.listFails = true;
    await ingest().runFull();
    expect(vicSource()).toMatchObject({ servedFrom: 'priceil', passStreak: 0 });
    expect(vicSource().reason).toContain('C1');
  });

  it('serves a store from PriceIL when its newest file is older than 36 hours (S1)', async () => {
    await ingest().runFull();
    now = new Date('2026-12-11T05:30:00Z'); // no new file for two days
    vic.files[0].fails = true;
    await ingest().runFull();
    expect(repo.stateOf(['v75']).get('v75')).toMatchObject({ servedFrom: 'priceil', reason: 'S1' });
  });

  it('records the fitness results of the files, the stores and the chains', async () => {
    await ingest().runFull();
    const checks = (h.raw.prepare('SELECT DISTINCT "check" AS c FROM fitness_results ORDER BY c').all() as Array<{ c: string }>).map((r) => r.c);
    expect(checks).toEqual(['C1', 'C2', 'C3', 'C4', 'C5', 'F1', 'F2', 'F3', 'S1']);
  });
});

describe('the hourly delta pass (Rami Levy and Victory)', () => {
  it('applies the deltas after the watermark in published order, and a gap stops the later ones until the next full file', async () => {
    await ingest().runFull();
    vic.publish({ kind: 'Price', store: '75', at: '2026-12-09T02:00:00Z', bytes: xml([['7290000000001', 1]]) }); // before the full file: ignored
    vic.publish({ kind: 'Price', store: '75', at: '2026-12-09T06:20:00Z', bytes: xml([['7290000000001', 9.5]]) });
    vic.publish({ kind: 'Price', store: '75', at: '2026-12-09T07:20:00Z', fails: true });
    vic.publish({ kind: 'Price', store: '75', at: '2026-12-09T08:20:00Z', bytes: xml([['7290000000001', 9]]) });
    now = new Date('2026-12-09T08:25:00Z');
    const [v] = await ingest().runDeltas();
    expect(v).toMatchObject({ applied: 1, failed: 1, gaps: 1 });
    expect(prices('v75')['7290000000001']).toBe(9.5); // the 08:20 delta waits behind the gap
    expect(repo.stateOf(['v75']).get('v75')!.deltaGapSince).toBe('2026-12-09T07:20:00.000Z');

    // next hour: still a gap, nothing applied
    now = new Date('2026-12-09T09:25:00Z');
    expect((await ingest().runDeltas())[0]).toMatchObject({ applied: 0, gaps: 1 });

    // the next full file resets the store and clears the gap
    now = new Date('2026-12-10T05:30:00Z');
    vic.publish({ kind: 'PriceFull', store: '75', at: '2026-12-10T03:15:00Z', bytes: xml(basket(12)) });
    await ingest().runFull();
    expect(repo.stateOf(['v75']).get('v75')!.deltaGapSince).toBeNull();
    expect(prices('v75')['7290000000001']).toBe(12);
  });

  it('a newer full file is applied instead of the deltas before it', async () => {
    await ingest().runFull();
    rami.publish({ kind: 'Price', store: '39', at: '2026-12-09T04:00:00Z', bytes: xml([['7290000000001', 1]]) });
    rami.publish({ kind: 'PriceFull', store: '39', at: '2026-12-09T05:00:00Z', bytes: xml(basket(20)) });
    rami.publish({ kind: 'Price', store: '39', at: '2026-12-09T06:00:00Z', bytes: xml([['7290000000002', 2]]) });
    now = new Date('2026-12-09T06:20:00Z');
    const [, r] = await ingest().runDeltas();
    expect(r).toMatchObject({ applied: 2, gaps: 0 });
    expect(prices('r39')).toMatchObject({ '7290000000001': 20, '7290000000002': 2 });
    expect(rami.downloads.some((n) => n.includes('202612090400'))).toBe(false);
  });

  it('runs only for the chains that publish deltas', async () => {
    const reports = await new PriceFileIngest({ repo, adapters: [vic.adapter, rami.adapter, { ...vic.adapter, key: 'shufersal', capabilities: CAPABILITIES.shufersal }], targets, now: () => now }).runDeltas();
    expect(reports.map((r) => r.chainId)).toEqual([VIC, RAMI]);
  });
});

describe('after a pass (Layer 2: registry learning)', () => {
  it('is told the chains whose files were applied; its failure does not fail the pass', async () => {
    const seen: string[][] = [];
    const run = (afterPass: (ids: string[]) => void) => new PriceFileIngest({ repo, adapters: [vic.adapter, rami.adapter], targets, evalBarcodes: EVAL, now: () => now, afterPass }).runFull();
    await run((ids) => seen.push(ids));
    expect(seen).toEqual([[VIC, RAMI]]);
    // nothing new applied: not called
    await run((ids) => seen.push(ids));
    expect(seen).toHaveLength(1);
    now = new Date('2026-12-10T05:30:00Z');
    vic.publish({ kind: 'PriceFull', store: '75', at: '2026-12-10T03:15:00Z', bytes: xml(basket(11)) });
    const reports = await run(() => {
      throw new Error('learning failed');
    });
    expect(reports[0]).toMatchObject({ chainId: VIC, applied: 1 });
  });
});
