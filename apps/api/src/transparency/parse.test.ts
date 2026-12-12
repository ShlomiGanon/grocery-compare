import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseClub, parseLocalDateTime, parsePromoFull } from './parse';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const NOW = new Date('2026-12-06T10:00:00Z');
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** a fixture as the chain publishes it: gzip, with the chain's encoding */
const published = (name: string, encoding: 'utf8-bom' | 'utf8' | 'utf16le' = 'utf8') => {
  const xml = readFileSync(join(FIX, name), 'utf8');
  const bytes = encoding === 'utf8-bom' ? Buffer.concat([BOM, Buffer.from(xml)]) : encoding === 'utf16le' ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]) : Buffer.from(xml);
  return gzipSync(bytes);
};
const by = (r: Awaited<ReturnType<typeof parsePromoFull>>, id: string) => r.promotions.filter((p) => p.promoId === id || p.promoId.startsWith(`${id}#`));

describe('club expressions', () => {
  it.each([
    ['0', { kind: 'public' }],
    ['0 - כלל הלקוחות', { kind: 'public' }],
    ['', { kind: 'public' }],
    ['2', { kind: 'club', code: '2', labels: [] }],
    ['2 - מועדון אשראי של הקמעונאי', { kind: 'club', code: '2', labels: ['מועדון אשראי של הקמעונאי'] }],
    ['(2=מועדון קרפור אשראי|2=מועדון אפליקציה)', { kind: 'club', code: '2', labels: ['מועדון קרפור אשראי', 'מועדון אפליקציה'] }],
    ['2=מועדון קרפור אשראי', { kind: 'club', code: '2', labels: ['מועדון קרפור אשראי'] }],
    ['(1=מועדון שיווק   השקמה|1=מועדון חברתי)', { kind: 'club', code: '1', labels: ['מועדון שיווק השקמה', 'מועדון חברתי'] }],
    ['(0=מועדון קרפור אשראי|0=מועדון אפליקציה)', { kind: 'zero_named', labels: ['מועדון קרפור אשראי', 'מועדון אפליקציה'] }],
  ])('%s', (raw, want) => expect(parseClub(raw)).toEqual(want));

  it.each([
    ['((2=מועדון לקוחות אשראי))&(3=תווי זיכוי מימוש|3=מולטיפס תו רמי לוי|3=עיגול אגורות)'],
    ['3'],
    ['(1=מועדון|2=אשראי)'],
  ])('%s cannot be checked against a user\'s clubs', (raw) => expect(parseClub(raw).kind).toBe('unsupported'));
});

describe('PromoFull parsing (fixtures per chain)', () => {
  it('Shufersal (gzip, UTF-8 BOM): single and group N-for-₪P, fixed price with a basket limit; coupon, weighted bundle and type 12 skipped', async () => {
    const r = await parsePromoFull(published('promofull-shufersal.xml', 'utf8-bom'), NOW);
    expect(by(r, '900101')).toEqual([expect.objectContaining({ rule: 'bundle', minQty: 2, discountedPrice: 19.9, clubId: '0', barcodes: ['7290000000101'], description: 'קטיף 2 ב19.90 מלפפון בייבי אורגני 200 גר' })]);
    expect(by(r, '900102')).toEqual([expect.objectContaining({ rule: 'unit_price', discountedPrice: 22.9, minQty: null, maxApplications: 3, barcodes: ['7290000000102', '7290000000103'] })]);
    expect(by(r, '900103')).toEqual([expect.objectContaining({ rule: 'bundle', minQty: 3, discountedPrice: 20, minPurchase: 100, barcodes: ['7290000000104', '7290000000105'] })]);
    expect(by(r, '900101')[0].startsAt).toEqual(new Date('2026-11-30T22:00:00Z')); // midnight Israel time
    expect(r.stats).toMatchObject({ kept: 3, skipped_coupon: 1, skipped_weighted_bundle: 1, skipped_reward_type: 1 });
  });

  it('Rami Levy: club 1 with both club names; "credit club AND a payment means" skipped; multi-group and ended skipped; min purchase and limit kept', async () => {
    const r = await parsePromoFull(published('promofull-rami-levy.xml'), NOW);
    expect(by(r, '0001500001')).toEqual([expect.objectContaining({ rule: 'bundle', minQty: 4, discountedPrice: 16.9, minPurchase: null })]);
    expect(by(r, '0001500002')).toEqual([expect.objectContaining({ rule: 'bundle', minQty: 8, discountedPrice: 6.5, minPurchase: 75, maxApplications: 8 })]);
    expect(by(r, '0001500004')).toEqual([expect.objectContaining({ rule: 'bundle', clubId: '1', minQty: 3, discountedPrice: 30 })]);
    expect(r.clubLabels).toEqual({ '1': ['מועדון שיווק השקמה', 'מועדון חברתי'] });
    expect(r.stats).toMatchObject({ kept: 3, skipped_club_condition: 1, skipped_multi_group: 1, skipped_ended: 1 });
  });

  it('Carrefour: whole-day hours are no window; "0=<club>" goes to the club the file names elsewhere; a weighted item gets its own per-kg rule; a real window is skipped', async () => {
    const r = await parsePromoFull(published('promofull-carrefour.xml'), NOW);
    expect(by(r, '0011300001')).toEqual([expect.objectContaining({ rule: 'bundle', clubId: '2', minQty: 3, discountedPrice: 12 })]);
    expect(by(r, '0011300002')).toEqual([expect.objectContaining({ rule: 'percent', clubId: '2', discountRate: 20 })]);
    const split = by(r, '0011300003');
    expect(split.map((p) => [p.rule, p.discountedPrice, p.barcodes[0]])).toEqual([
      ['unit_price', 15.9, '7290000000303'],
      ['unit_price', 39.9, '2900000000304'],
    ]);
    expect(r.clubLabels).toEqual({ '2': ['מועדון קרפור אשראי', 'מועדון אפליקציה'] });
    expect(r.stats).toMatchObject({ kept: 3, skipped_time_window: 1 });
  });

  it('Victory: a repeated PromotionID stays two promotions; an end hour that repeats the end date-time is no window, "from 15:00" is; type 0 skipped', async () => {
    const r = await parsePromoFull(published('promofull-victory.xml'), NOW);
    expect(by(r, '266356').map((p) => p.barcodes[0])).toEqual(['7290000000401', '7290000000402']);
    expect(by(r, '266400')).toEqual([expect.objectContaining({ rule: 'bundle', clubId: '2', minQty: 2, discountedPrice: 15.9 })]);
    expect(by(r, '266356')[0].raw.additionalrestrictions).toContain('הרשת רשאית');
    expect(r.stats).toMatchObject({ kept: 3, skipped_time_window: 1, skipped_reward_type: 1 });
  });

  it('the same file in UTF-16LE gives the same promotions', async () => {
    const a = await parsePromoFull(published('promofull-victory.xml'), NOW);
    const b = await parsePromoFull(published('promofull-victory.xml', 'utf16le'), NOW);
    expect(b.promotions).toEqual(a.promotions);
  });

  it('date-times are Israel local time', () => {
    expect(parseLocalDateTime('2026-07-01T00:00:00.000')).toEqual(new Date('2026-06-30T21:00:00Z'));
    expect(parseLocalDateTime('2026-12-31 23:59')).toEqual(new Date('2026-12-31T21:59:00Z'));
    expect(parseLocalDateTime('')).toBeNull();
  });
});
