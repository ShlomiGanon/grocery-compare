import { israelTime } from './adapters';
import type { ParsedPromotion } from './repo';
import { decodeFile, findAll, leaves, records, type XmlNode } from './xml';

/**
 * PromoFull → promotions the promo optimiser can take (docs/TRANSPARENCY_NOTES.md §2). Supported, per reward type:
 *   1 / 10  "N for ₪P" on one product / across the group  → bundle {quantity: MinQty, price: DiscountedPrice}
 *           (no price but a rate: "N at x % off"          → percent {minQty: N})
 *   3       fixed sale price per unit or per kg            → unit_price {price}
 *   2       x % off                                        → percent {percent, minQty}
 * with MinPurchaseAmount → minPurchase and RedemptionLimit → maxApplications. Everything else is skipped and counted, never guessed:
 * coupon-only, 100 % "gift" rewards, multi-group promotions, real time-of-day windows, weighted bundles, reward types 0 / 12 / other,
 * club conditions that cannot be checked (a payment means, several different clubs), ended or malformed promotions.
 */

export const SKIP_REASONS = ['coupon', 'gift', 'multi_group', 'time_window', 'weighted_bundle', 'reward_type', 'club_condition', 'ended', 'invalid'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export interface ParseResult {
  promotions: ParsedPromotion[];
  /** kept, and skipped_<reason> per reason (promotions, not items) */
  stats: Record<string, number>;
  /** club code → the club names the file gives it (for data/clubs.json) */
  clubLabels: Record<string, string[]>;
}

/* ------------------------------ club ------------------------------ */

export type ClubParse = { kind: 'public' } | { kind: 'club'; code: string; labels: string[] } | { kind: 'zero_named'; labels: string[] } | { kind: 'unsupported'; why: string };

/**
 * ClubID as each chain writes it:
 *   "0" / "0 - כלל הלקוחות"                                   → public
 *   "2" / "2 - מועדון אשראי של הקמעונאי"                       → club 2
 *   "(2=מועדון קרפור אשראי|2=מועדון אפליקציה)"                → club 2 (a member of either qualifies; both are code 2)
 *   "((2=מועדון לקוחות אשראי))&(3=תווי זיכוי ...|3=...)"      → unsupported: also needs a payment means
 *   "(0=מועדון קרפור אשראי|0=מועדון אפליקציה)"                → code 0 but names clubs: resolved by name against the file's other codes
 *   "3" alone (other conditions), or alternatives with different codes → unsupported
 */
export function parseClub(raw: string | undefined): ClubParse {
  const s = (raw ?? '').trim();
  if (!s) return { kind: 'public' };
  const simple = /^(\d+)\s*(?:-\s*(.*))?$/.exec(s);
  if (simple) {
    const code = String(Number(simple[1]));
    if (code === '0') return { kind: 'public' };
    if (code === '3') return { kind: 'unsupported', why: 'other condition' };
    return { kind: 'club', code, labels: simple[2]?.trim() ? [simple[2].trim()] : [] };
  }
  if (s.includes('&')) return { kind: 'unsupported', why: 'needs more than a club' };
  const alts = [...s.matchAll(/(\d+)\s*=\s*([^|()&]+)/g)].map((m) => ({ code: String(Number(m[1])), label: m[2].replace(/\s+/g, ' ').trim() }));
  if (!alts.length) return { kind: 'unsupported', why: 'unreadable' };
  const codes = new Set(alts.map((a) => a.code));
  const labels = [...new Set(alts.map((a) => a.label).filter(Boolean))];
  if (codes.size > 1) return { kind: 'unsupported', why: 'several clubs' };
  const [code] = codes;
  if (code === '0') return labels.length ? { kind: 'zero_named', labels } : { kind: 'public' };
  if (code === '3') return { kind: 'unsupported', why: 'other condition' };
  return { kind: 'club', code, labels };
}

/* ------------------------------ fields ------------------------------ */

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null;
  const n = Number(s.trim());
  return Number.isFinite(n) ? n : null;
};

/** "2026-12-01T00:00:00.000" / "2026-12-01 00:00" (Israel time) → Date */
export function parseLocalDateTime(s: string | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec((s ?? '').trim());
  if (!m) return null;
  return israelTime(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

const hhmm = (s: string | undefined) => /^(\d{2}):(\d{2})/.exec((s ?? '').trim())?.slice(1, 3).join(':') ?? null;
/**
 * a real time-of-day window: an hour field that is neither the whole day (00:00/00:01 – 23:59) nor just the time part of the
 * promotion's own start / end date-time (Victory repeats "14:59" of an end date-time in PromotionEndHour)
 */
function timeWindow(l: Record<string, string>): boolean {
  const sh = hhmm(l.promotionstarthour), eh = hhmm(l.promotionendhour);
  const sdt = hhmm(l.promotionstartdatetime?.slice(11)), edt = hhmm(l.promotionenddatetime?.slice(11));
  const startWindow = !!sh && sh !== '00:00' && sh !== '00:01' && sh !== sdt;
  const endWindow = !!eh && eh !== '23:59' && eh !== '00:00' && eh !== edt;
  const days = (l.promotiondays ?? '').replace(/\D/g, '');
  const dayWindow = days.length > 0 && new Set(days).size < 7;
  return startWindow || endWindow || dayWindow;
}

interface ItemFields {
  code: string;
  rewardType: string;
  minQty: number | null;
  maxQty: number | null;
  rate: number | null;
  price: number | null;
  weighted: boolean;
}

function itemOf(n: XmlNode, promo: Record<string, string>): ItemFields | null {
  const l = leaves(n);
  const code = (l.itemcode ?? '').trim();
  if (!/^\d{4,14}$/.test(code)) return null;
  const minQty = num(l.minqty ?? promo.minqty);
  return {
    code,
    rewardType: (l.rewardtype ?? promo.rewardtype ?? '').trim(),
    minQty,
    maxQty: num(l.maxqty ?? promo.maxqty),
    rate: num(l.discountrate ?? promo.discountrate),
    price: num(l.discountedprice ?? promo.discountedprice),
    weighted: (l.bisweighted ?? l.isweighted ?? '') === '1' || (minQty !== null && minQty > 0 && !Number.isInteger(minQty)),
  };
}

/* ------------------------------ promotion ------------------------------ */

type Draft = Omit<ParsedPromotion, 'clubId'> & { club: ClubParse; node?: number };

function toDrafts(node: XmlNode, now: Date): { drafts: Draft[]; skip?: SkipReason } {
  const l = leaves(node);
  const club = parseClub(l.clubid);
  const startsAt = parseLocalDateTime(l.promotionstartdatetime ?? l.promotionstartdate);
  const endsAt = parseLocalDateTime(l.promotionenddatetime ?? l.promotionenddate);
  if (!startsAt || !endsAt || !l.promotionid) return { drafts: [], skip: 'invalid' };
  if (endsAt < now) return { drafts: [], skip: 'ended' };
  if (l.additionaliscoupon === '1') return { drafts: [], skip: 'coupon' };
  if (club.kind === 'unsupported') return { drafts: [], skip: 'club_condition' };
  if (timeWindow(l)) return { drafts: [], skip: 'time_window' };
  const groups = findAll(node, 'Group');
  if (groups.length > 1) return { drafts: [], skip: 'multi_group' };
  const minPurchase = num(groups[0] ? leaves(groups[0]).minpurchaseamount : l.minpurchaseamount);
  const items = [...findAll(node, 'PromotionItem'), ...(findAll(node, 'PromotionItem').length ? [] : findAll(node, 'Item'))].map((n) => itemOf(n, l)).filter((x): x is ItemFields => !!x);
  if (!items.length) return { drafts: [], skip: 'invalid' };

  // items normally share one reward; when they don't, each reward is its own rule over its items
  const bySig = new Map<string, ItemFields[]>();
  for (const it of items) {
    const sig = [it.rewardType, it.minQty, it.rate, it.price, it.weighted].join('|');
    (bySig.get(sig) ?? bySig.set(sig, []).get(sig)!).push(it);
  }
  const redemption = num(l.redemptionlimit);
  const raw: Record<string, string> = {};
  for (const k of ['clubid', 'allowmultiplediscounts', 'redemptionlimit', 'minnoofitemoffered', 'isgiftitem', 'promotionstarthour', 'promotionendhour', 'promotiondays'])
    if (l[k]) raw[k] = l[k];
  if (l.additionalrestrictions) raw.additionalrestrictions = l.additionalrestrictions.slice(0, 200);

  const drafts: Draft[] = [];
  let skip: SkipReason | undefined;
  let part = 0;
  for (const group of bySig.values()) {
    const it = group[0];
    const base = {
      promoId: bySig.size > 1 ? `${l.promotionid}#${++part}` : l.promotionid,
      description: (l.promotiondescription ?? '').trim(),
      rewardType: it.rewardType,
      minQty: it.minQty,
      maxQty: it.maxQty,
      minPurchase: minPurchase && minPurchase > 0 ? minPurchase : null,
      maxApplications: redemption && redemption > 0 ? Math.floor(redemption) : null,
      startsAt,
      endsAt,
      barcodes: [...new Set(group.map((g) => g.code))],
      raw,
      club,
    };
    const q = it.minQty !== null && it.minQty >= 2 && Number.isInteger(it.minQty) ? it.minQty : null;
    if (it.rewardType === '1' || it.rewardType === '10') {
      if (it.rate === 100 && !it.price) skip = 'gift';
      else if (it.weighted) skip = 'weighted_bundle';
      else if (it.price !== null && it.price > 0 && it.minQty !== null && it.minQty >= 1 && Number.isInteger(it.minQty))
        drafts.push({ ...base, rule: 'bundle', discountedPrice: it.price, discountRate: null, minQty: it.minQty });
      else if (it.rate !== null && it.rate > 0 && it.rate < 100) drafts.push({ ...base, rule: 'percent', discountedPrice: null, discountRate: it.rate, minQty: q });
      else skip = 'invalid';
    } else if (it.rewardType === '3') {
      if (it.price !== null && it.price > 0) drafts.push({ ...base, rule: 'unit_price', discountedPrice: it.price, discountRate: null, minQty: it.weighted ? null : q });
      else skip = 'invalid';
    } else if (it.rewardType === '2') {
      if (it.rate !== null && it.rate >= 100) skip = 'gift';
      else if (it.rate !== null && it.rate > 0) drafts.push({ ...base, rule: 'percent', discountedPrice: null, discountRate: it.rate, minQty: q });
      else skip = 'invalid';
    } else skip = 'reward_type';
  }
  return { drafts, skip: drafts.length ? undefined : skip };
}

/** streams one PromoFull (gzip or plain, any of the chains' encodings) */
export async function parsePromoFull(bytes: Uint8Array | AsyncIterable<Uint8Array>, now: Date): Promise<ParseResult> {
  const stats: Record<string, number> = { kept: 0 };
  for (const r of SKIP_REASONS) stats[`skipped_${r}`] = 0;
  const drafts: Draft[] = [];
  const codeOfLabel = new Map<string, string>();
  let index = 0;
  for await (const node of records(decodeFile(bytes), 'Promotion')) {
    const { drafts: d, skip } = toDrafts(node, now);
    if (skip) stats[`skipped_${skip}`]++;
    index++;
    for (const x of d) {
      x.node = index;
      if (x.club.kind === 'club') for (const lab of x.club.labels) codeOfLabel.set(lab, x.club.code);
      drafts.push(x);
    }
  }
  const clubLabels: Record<string, string[]> = {};
  const promotions: ParsedPromotion[] = [];
  const counted = new Set<number>();
  const keptNodes = new Set<number>();
  for (const { club, node, ...p } of drafts) {
    let clubId = '0';
    if (club.kind === 'club') clubId = club.code;
    else if (club.kind === 'zero_named') {
      // "0=<club name>": club-only, under the code the same file gives that club elsewhere; unknown names are not guessed
      const codes = new Set(club.labels.map((lab) => codeOfLabel.get(lab)));
      const [code] = codes;
      if (codes.size !== 1 || !code) {
        if (!counted.has(node!)) stats.skipped_club_condition++;
        counted.add(node!);
        continue;
      }
      clubId = code;
    }
    if (club.kind === 'club' || club.kind === 'zero_named') for (const lab of club.labels) if (!(clubLabels[clubId] ??= []).includes(lab)) clubLabels[clubId].push(lab);
    promotions.push({ ...p, clubId });
    keptNodes.add(node!);
  }
  stats.kept = keptNodes.size;
  return { promotions, stats, clubLabels };
}
