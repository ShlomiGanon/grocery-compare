import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyClubPricing } from '../src/engine/clubs';
import { priceBasket } from '../src/engine/promo';
import type { BasketPricing, PricedLine } from '../src/engine/types';
import { CHAIN_IDS, createAdapter, parseFileName, type ChainKey } from '../src/transparency/adapters';
import { parsePromoFull } from '../src/transparency/parse';
import { chainClubId, toEnginePromos } from '../src/transparency/promos';
import { promoKey, type StoredPromotion } from '../src/transparency/repo';
import { parsePrices } from '../src/prices/files/parse-prices';
import { isIssue } from '../src/prices/files/price-record';

/**
 * pnpm transparency:impact --dir <folder> [--fetch shufersal:1,rami_levy:737,carrefour:89] [--baskets ../../data/eval-baskets.json]
 *                          [--clubs ../../data/clubs.json] [--max-age-hours 36] [--out <report.md>]
 *
 * Phase 10 impact measurement. For every branch with both files in --dir (PriceFull = the branch's own regular prices, PromoFull =
 * its promotions; both from the chain's official portal, nothing from PriceIL), every basket of data/eval-baskets.json is priced by the
 * engine itself (applyClubPricing + priceBasket, as in a comparison) twice: as a non-member (public promotions only) and as a member
 * of the chain's club(s) listed in data/clubs.json. --fetch first downloads the newest PriceFull and PromoFull of the given file store
 * numbers into --dir (under their published names). Prints the tables as Markdown (and writes them to --out) plus a JSON summary.
 */
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dir = arg('dir');
if (!dir) {
  console.error('usage: pnpm transparency:impact --dir <folder> [--fetch shufersal:1,rami_levy:737] [--baskets ../../data/eval-baskets.json] [--out report.md]');
  process.exit(2);
}
const basketsFile = resolve(arg('baskets') ?? '../../data/eval-baskets.json');
const clubsFile = resolve(arg('clubs') ?? '../../data/clubs.json');
const maxAgeHours = Number(arg('max-age-hours') ?? 36);
const now = new Date();

interface Basket {
  id: string;
  nameHe: string;
  description: string;
  /** a targeted check basket: priced only at this chain's branches (chain id) */
  chain?: string;
  items: Array<{ barcode: string; name: string; qty: number }>;
}
const baskets = JSON.parse(readFileSync(basketsFile, 'utf8')) as Basket[];
const registry = JSON.parse(readFileSync(clubsFile, 'utf8')) as { chains: Array<{ chainId: string; chainName?: string; promo_on_top?: boolean; clubs?: Array<{ code: string; nameHe: string }> }> };
const CHAIN_NAMES: Record<string, string> = { [CHAIN_IDS.shufersal]: 'שופרסל', [CHAIN_IDS.rami_levy]: 'רמי לוי', [CHAIN_IDS.carrefour]: 'קרפור', [CHAIN_IDS.victory]: 'ויקטורי' };

async function fetchFiles(spec: string) {
  mkdirSync(dir!, { recursive: true });
  for (const part of spec.split(',')) {
    const [key, store] = part.split(':') as [ChainKey, string];
    const adapter = createAdapter(key, { timeoutMs: 120_000 });
    for (const kind of ['PriceFull', 'PromoFull'] as const) {
      const [file] = await adapter.listFiles(kind, [store]);
      if (!file) throw new Error(`${key} ${store}: no ${kind} file listed`);
      writeFileSync(join(dir!, file.name.endsWith('.gz') || file.name.endsWith('.xml') ? file.name : `${file.name}.gz`), await adapter.download(file));
      console.error(`fetched ${file.name}`);
    }
  }
}

/**
 * A branch's regular prices through the production parser (parsePrices, design note section 3), so the measurement and Layer 1 read
 * prices the same way. Only valid items (F1's limits); weighted items stay per kg here, as published, for the engine below.
 */
async function regularPrices(bytes: Uint8Array) {
  const out = new Map<string, { price: number; weighted: boolean }>();
  for await (const r of parsePrices(bytes)) {
    if (isIssue(r)) continue;
    out.set(r.barcode, { price: r.isWeighted ? Math.round(r.price * 10 * 10_000) / 10_000 : r.price, weighted: r.isWeighted });
  }
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

interface Row {
  basket: string;
  chain: string;
  store: string;
  items: number;
  found: number;
  publicPromoItems: number;
  clubPriceItems: number;
  regular: number;
  nonMember: number;
  member: number;
  publishedAt: string;
}

async function main() {
  const fetchSpec = arg('fetch');
  if (fetchSpec) await fetchFiles(fetchSpec);
  const files = readdirSync(dir!).map((name) => ({ name, p: parseFileName(name) })).filter((f) => f.p?.fileStoreId);
  const pairs = files
    .filter((f) => f.p!.kind.toLowerCase() === 'pricefull')
    .map((price) => ({ price, promo: files.filter((f) => f.p!.kind.toLowerCase() === 'promofull' && f.p!.chainId === price.p!.chainId && f.p!.fileStoreId === price.p!.fileStoreId).sort((a, b) => +b.p!.publishedAt - +a.p!.publishedAt)[0] }))
    .filter((x) => x.promo);
  if (!pairs.length) throw new Error(`no PriceFull + PromoFull pair in ${dir}`);

  const rows: Row[] = [];
  for (const { price, promo } of pairs) {
    const chainId = price.p!.chainId;
    const store = price.p!.fileStoreId!;
    const prices = await regularPrices(readFileSync(join(dir!, price.name)));
    const parsed = await parsePromoFull(readFileSync(join(dir!, promo.name)), now);
    const reg = registry.chains.find((c) => c.chainId === chainId);
    const memberOf = new Set((reg?.clubs ?? []).map((c) => chainClubId(chainId, c.code)));
    const fresh = now.getTime() - promo.p!.publishedAt.getTime() <= maxAgeHours * 3_600_000;
    const stored: StoredPromotion[] = fresh ? parsed.promotions.map(({ raw: _raw, ...p }) => ({ ...p, promoKey: promoKey(chainId, { ...p, raw: _raw }), chainId })) : [];
    console.error(`${CHAIN_NAMES[chainId] ?? chainId} ${store}: ${prices.size} prices, ${parsed.promotions.length} promotions kept, file ${promo.p!.publishedAt.toISOString()}${fresh ? '' : ' (older than the limit: not applied)'}; clubs: ${[...memberOf].join(' ') || 'none'}`);

    for (const b of baskets.filter((x) => !x.chain || x.chain === chainId)) {
      const lines: PricedLine[] = [];
      for (const it of b.items) {
        const q = prices.get(it.barcode);
        if (q) lines.push({ productId: it.barcode, qty: it.qty, isWeighted: q.weighted, unitPrice: q.price, priceUpdatedAt: now });
      }
      const barcodesOf = new Map(lines.map((l) => [l.productId, new Set([l.productId])]));
      const promos = toEnginePromos(stored, barcodesOf);
      const run = (clubs: ReadonlySet<string>): BasketPricing => {
        const kept = applyClubPricing(promos, { chainHasClubData: memberOf.size > 0, userClubs: clubs, promoOnTop: reg?.promo_on_top ?? true }).promos;
        return priceBasket(lines, kept, { now, userClubs: clubs });
      };
      const off = run(new Set());
      const on = run(memberOf);
      rows.push({
        basket: b.id,
        chain: chainId,
        store,
        items: b.items.length,
        found: lines.length,
        publicPromoItems: off.lines.filter((l) => l.promos.length > 0).length,
        clubPriceItems: on.lines.filter((l) => l.promos.some((p) => p.clubOnly)).length,
        regular: r2(off.subtotal),
        nonMember: r2(off.total),
        member: r2(on.total),
        publishedAt: promo.p!.publishedAt.toISOString(),
      });
    }
  }

  const pct = (save: number, of: number) => (of > 0 ? `${((save / of) * 100).toFixed(1)}%` : '—');
  const money = (n: number) => `₪${n.toFixed(2)}`;
  const name = (id: string) => baskets.find((b) => b.id === id)?.nameHe ?? id;
  const chainLabel = (r: Pick<Row, 'chain' | 'store'>) => `${CHAIN_NAMES[r.chain] ?? r.chain} ${r.store}`;
  const md: string[] = [];
  md.push(`Measured ${now.toISOString().slice(0, 16)}Z. Regular prices from each branch's PriceFull; promotions from its PromoFull (club off = public promotions only; club on = also the chain's club prices).`, '');
  md.push('| Basket | Branch | Items found | Items with a public promo | Items with a club price | Total before | After (club off) | After (club on) | Saving club off | Saving club on |');
  md.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    md.push(`| ${name(r.basket)} | ${chainLabel(r)} | ${r.found}/${r.items} | ${r.publicPromoItems} | ${r.clubPriceItems} | ${money(r.regular)} | ${money(r.nonMember)} | ${money(r.member)} | ${money(r.regular - r.nonMember)} (${pct(r.regular - r.nonMember, r.regular)}) | ${money(r.regular - r.member)} (${pct(r.regular - r.member, r.regular)}) |`);
  }
  md.push('', '| Branch | Baskets with a club saving | Total before | After (club off) | After (club on) | Saving club off | Saving club on |', '|---|---|---|---|---|---|---|');
  for (const key of [...new Set(rows.map((r) => `${r.chain}|${r.store}`))]) {
    const rs = rows.filter((r) => `${r.chain}|${r.store}` === key);
    const sum = (f: (r: Row) => number) => r2(rs.reduce((s, r) => s + f(r), 0));
    const [regular, off, on] = [sum((r) => r.regular), sum((r) => r.nonMember), sum((r) => r.member)];
    md.push(`| ${chainLabel(rs[0])} | ${rs.filter((r) => r.member < r.nonMember).length}/${rs.length} | ${money(regular)} | ${money(off)} | ${money(on)} | ${money(regular - off)} (${pct(regular - off, regular)}) | ${money(regular - on)} (${pct(regular - on, regular)}) |`);
  }
  const text = md.join('\n');
  console.log(text);
  if (arg('out')) writeFileSync(resolve(arg('out')!), text + '\n');
  console.error(JSON.stringify({ rows: rows.length, clubSavingPerChain: Object.fromEntries([...new Set(rows.map((r) => r.chain))].map((c) => [CHAIN_NAMES[c] ?? c, rows.filter((r) => r.chain === c && r.member < r.nonMember).length])) }));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
