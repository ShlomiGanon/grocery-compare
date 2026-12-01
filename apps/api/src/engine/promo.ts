import type {
  BasketPricing,
  BasketPromo,
  BasketPromoUse,
  ItemPromo,
  LinePromoUse,
  PricedLine,
  PricedLineResult,
  Promo,
  PromoContext,
} from './types';

/**
 * Basket-level promotion optimiser for ONE store.
 *
 * Model
 *  - Every basket line is expanded into "slots": one slot per whole unit plus (for fractional
 *    quantities, e.g. 1.3 kg) one fractional slot. Slots of a line are consumed highest-cost first.
 *  - A unit/slot may be covered by AT MOST ONE promo (no stacking) unless the promo is a
 *    `stackable` percent promo (source says it combines) — those are applied afterwards on top.
 *  - An "application" consumes slots of a promo's group (mix-and-match across products):
 *      bundle      : exactly `quantity` whole-unit slots from the group for a lump `price`
 *      percent/unit_price : m >= minQty slots, once per promo
 *  - We search over sequences of applications with memoised DFS (state = consumed slots per line
 *    + applications per promo) and keep the sequence with the largest total saving. So overlapping
 *    promos compete for the same units and the globally best assignment wins.
 *  - `minPurchase` basis (ctx.minPurchaseBasis):
 *      'regular'            (default) the REGULAR-price subtotal of the whole basket. Independent of
 *                           which promos win.
 *      'after_item_promos'  the basket subtotal AFTER item-level promos. That is circular for item
 *                           promos (a conditional promo lowers the very total it is conditioned on),
 *                           so we enumerate sets of conditional promos and keep only self-consistent
 *                           sets (every enabled promo's threshold is met by the resulting total),
 *                           picking the set with the largest saving. Basket-level promos use the
 *                           post-item-promo total (no circularity).
 *  - Basket-level promos (% / fixed off the basket) apply to the post-item-promo total; the single
 *    best non-stackable one wins, stackable ones all apply.
 *  - Money is handled in integer agorot internally.
 *
 * Search bounds: `maxStates` explored states and `maxMillis` wall-clock, shared across the whole
 * call. If either is hit the best sequence found so far is completed greedily and `optimal` is false.
 */

const toAg = (n: number) => Math.round(n * 100);
const fromAg = (n: number) => n / 100;
const EPS = 1e-9;
const MAX_ENUM_CONDITIONAL = 8;

interface Slot {
  cost: number; // agorot
  qty: number; // 1 for whole slot, <1 for fractional remainder
}

interface App {
  promo: number; // index into the promo list being solved
  take: Array<[line: number, count: number]>;
  saving: number;
  lineSav: Array<[line: number, units: number, saving: number]>;
}

interface Solved {
  saving: number;
  uses: Array<{ promo: ItemPromo; line: number; units: number; saving: number }>;
}

/** validity window + club membership (minPurchase is handled by the basis logic) */
export function isPromoActive(p: Promo, ctx: PromoContext): boolean {
  if (ctx.now < p.startsAt || ctx.now > p.endsAt) return false;
  if (p.clubId && !ctx.userClubs.has(p.clubId)) return false;
  return true;
}

export function priceBasket(lines: PricedLine[], promos: Promo[], ctx: PromoContext): BasketPricing {
  const basis = ctx.minPurchaseBasis ?? 'regular';
  const budget = {
    states: 0,
    maxStates: ctx.maxStates ?? 50_000,
    deadline: ctx.maxMillis ? performance.now() + ctx.maxMillis : Infinity,
    truncated: false,
  };

  const slots: Slot[][] = lines.map((l) => {
    const whole = Math.floor(l.qty + EPS);
    const frac = l.qty - whole;
    const arr: Slot[] = [];
    for (let i = 0; i < whole; i++) arr.push({ cost: toAg(l.unitPrice), qty: 1 });
    if (frac > 1e-6) arr.push({ cost: toAg(l.unitPrice * frac), qty: frac });
    return arr;
  });
  const lineCost = lines.map((l) => toAg(l.unitPrice * l.qty));
  const subtotalAg = lineCost.reduce((a, b) => a + b, 0);

  const active = promos.filter((p) => isPromoActive(p, ctx));
  const lineIdxByProduct = new Map<string, number>();
  lines.forEach((l, i) => lineIdxByProduct.set(l.productId, i));
  const meets = (p: Promo, basisAg: number) => p.minPurchase == null || basisAg / 100 + EPS >= p.minPurchase;

  const isStackable = (p: ItemPromo) => p.rule === 'percent' && p.stackable === true;
  const itemPromosAll = active.filter((p): p is ItemPromo => p.scope === 'item');
  const dfsAll = itemPromosAll.filter((p) => !isStackable(p));
  const stackAll = itemPromosAll.filter(isStackable);
  const basketAll = active.filter((p): p is BasketPromo => p.scope === 'basket');

  /* ------------------------------ solver for a promo set ------------------------------ */

  const lineIdxsOf = (p: ItemPromo): number[] => {
    const idx: number[] = [];
    for (const pid of new Set(p.productIds)) {
      const i = lineIdxByProduct.get(pid);
      if (i === undefined) continue;
      if (p.rule === 'bundle' && lines[i].isWeighted) continue;
      idx.push(i);
    }
    return idx;
  };

  /**
   * Promos that share no basket line cannot compete, so they are solved as independent components
   * (union-find over lines). Exact and far cheaper than one joint search when promos are sparse.
   */
  function solve(dfsPromos: ItemPromo[]): Solved {
    const parent = lines.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    for (const p of dfsPromos) {
      const idx = lineIdxsOf(p);
      for (let k = 1; k < idx.length; k++) parent[find(idx[k])] = find(idx[0]);
    }
    const comps = new Map<number, ItemPromo[]>();
    for (const p of dfsPromos) {
      const idx = lineIdxsOf(p);
      if (!idx.length) continue;
      const root = find(idx[0]);
      (comps.get(root) ?? comps.set(root, []).get(root)!).push(p);
    }
    const out: Solved = { saving: 0, uses: [] };
    for (const group of comps.values()) {
      const r = solveCore(group);
      out.saving += r.saving;
      out.uses.push(...r.uses);
    }
    return out;
  }

  function solveCore(dfsPromos: ItemPromo[]): Solved {
    const groups: number[][] = dfsPromos.map((p) => {
      const idx: number[] = [];
      for (const pid of new Set(p.productIds)) {
        const i = lineIdxByProduct.get(pid);
        if (i === undefined) continue;
        if (p.rule === 'bundle' && lines[i].isWeighted) continue;
        idx.push(i);
      }
      return idx;
    });

    const slotSaving = (p: ItemPromo, s: Slot): number => {
      if (p.rule === 'percent') return Math.round((s.cost * p.percent) / 100);
      if (p.rule === 'unit_price') return s.cost - toAg(p.price * s.qty);
      return 0;
    };

    /** Greedy merge of the group's remaining slots, highest cost first. */
    function orderedSlots(pIdx: number, consumed: number[], skip: (line: number, s: Slot) => boolean, limit: number) {
      const ptr = new Map<number, number>();
      for (const li of groups[pIdx]) ptr.set(li, consumed[li]);
      const out: Array<{ line: number; slot: Slot }> = [];
      while (out.length < limit) {
        let bestLine = -1;
        let bestCost = -1;
        for (const [li, k] of ptr) {
          const s = slots[li][k];
          if (!s || skip(li, s)) continue;
          if (s.cost > bestCost) {
            bestCost = s.cost;
            bestLine = li;
          }
        }
        if (bestLine < 0) break;
        const k = ptr.get(bestLine)!;
        out.push({ line: bestLine, slot: slots[bestLine][k] });
        ptr.set(bestLine, k + 1);
      }
      return out;
    }

    const tally = (picked: Array<{ line: number }>): Array<[number, number]> => {
      const m = new Map<number, number>();
      for (const x of picked) m.set(x.line, (m.get(x.line) ?? 0) + 1);
      return [...m.entries()];
    };

    function generate(consumed: number[], apps: number[]): App[] {
      const out: App[] = [];
      dfsPromos.forEach((p, j) => {
        if (groups[j].length === 0) return;
        if (p.rule === 'bundle') {
          const cap = p.maxApplications ?? Infinity;
          if (apps[j] >= cap || p.quantity < 1) return;
          const picked = orderedSlots(j, consumed, (_l, s) => s.qty !== 1, p.quantity);
          if (picked.length < p.quantity) return;
          const sum = picked.reduce((a, x) => a + x.slot.cost, 0);
          const saving = sum - toAg(p.price);
          if (saving <= 0) return;
          const per = new Map<number, { units: number; cost: number }>();
          for (const x of picked) {
            const e = per.get(x.line) ?? { units: 0, cost: 0 };
            e.units++;
            e.cost += x.slot.cost;
            per.set(x.line, e);
          }
          const lineSav: App['lineSav'] = [];
          let assigned = 0;
          const entries = [...per.entries()];
          entries.forEach(([li, e], k) => {
            const share = k === entries.length - 1 ? saving - assigned : Math.floor((saving * e.cost) / sum);
            assigned += share;
            lineSav.push([li, e.units, share]);
          });
          out.push({ promo: j, take: tally(picked), saving, lineSav });
        } else {
          if (apps[j] >= 1) return;
          const minQty = Math.max(1, p.minQty ?? 1);
          const cand = orderedSlots(j, consumed, (_li, s) => slotSaving(p, s) <= 0, Infinity);
          if (cand.length < minQty) return;
          const sizes = new Set<number>();
          for (let m = minQty; m <= Math.min(cand.length, 10); m++) sizes.add(m);
          sizes.add(cand.length);
          for (const m of sizes) {
            const pick = cand.slice(0, m);
            const per = new Map<number, { units: number; sav: number }>();
            let saving = 0;
            for (const x of pick) {
              const sv = slotSaving(p, x.slot);
              saving += sv;
              const e = per.get(x.line) ?? { units: 0, sav: 0 };
              e.units++;
              e.sav += sv;
              per.set(x.line, e);
            }
            if (saving <= 0) continue;
            out.push({
              promo: j,
              take: tally(pick),
              saving,
              lineSav: [...per.entries()].map(([li, e]) => [li, e.units, e.sav] as [number, number, number]),
            });
          }
        }
      });
      out.sort((a, b) => b.saving - a.saving);
      return out;
    }

    const memo = new Map<string, { value: number; app: App | null }>();
    const next = (consumed: number[], apps: number[], a: App): [number[], number[]] => {
      const c = consumed.slice();
      for (const [li, k] of a.take) c[li] += k;
      const ap = apps.slice();
      ap[a.promo] += 1;
      return [c, ap];
    };

    function dfs(consumed: number[], apps: number[]): number {
      const key = consumed.join(',') + '|' + apps.join(',');
      const hit = memo.get(key);
      if (hit) return hit.value;
      if (budget.truncated || ++budget.states > budget.maxStates || ((budget.states & 63) === 0 && performance.now() > budget.deadline)) {
        budget.truncated = true;
        return 0;
      }
      let best = 0;
      let bestApp: App | null = null;
      for (const a of generate(consumed, apps)) {
        const [c, ap] = next(consumed, apps, a);
        const v = a.saving + dfs(c, ap);
        if (v > best) {
          best = v;
          bestApp = a;
        }
      }
      memo.set(key, { value: best, app: bestApp });
      return best;
    }

    let consumed = lines.map(() => 0);
    let apps = dfsPromos.map(() => 0);
    dfs(consumed, apps);

    // reconstruct; where the search was cut off, finish greedily (largest saving first)
    const uses: Solved['uses'] = [];
    let saving = 0;
    for (let guard = 0; guard < 10_000; guard++) {
      const m = memo.get(consumed.join(',') + '|' + apps.join(','));
      const app = m ? m.app : generate(consumed, apps)[0] ?? null;
      if (!app) break;
      for (const [li, units, sav] of app.lineSav) uses.push({ promo: dfsPromos[app.promo], line: li, units, saving: sav });
      saving += app.saving;
      [consumed, apps] = next(consumed, apps, app);
    }
    return { saving, uses };
  }

  /* --------------------- choose the item-promo set (minPurchase basis) --------------------- */

  let solved: Solved;
  if (basis === 'regular') {
    solved = solve(dfsAll.filter((p) => meets(p, subtotalAg)));
  } else {
    const uncond = dfsAll.filter((p) => p.minPurchase == null);
    const cond = dfsAll.filter((p) => p.minPurchase != null).sort((a, b) => a.minPurchase! - b.minPurchase!);
    const subsets: ItemPromo[][] = [];
    if (cond.length <= MAX_ENUM_CONDITIONAL) {
      for (let mask = 0; mask < 1 << cond.length; mask++) subsets.push(cond.filter((_, i) => mask & (1 << i)));
    } else {
      for (let k = 0; k <= cond.length; k++) subsets.push(cond.slice(0, k)); // prefixes by threshold
    }
    let best: Solved | null = null;
    for (const E of subsets) {
      const r = solve([...uncond, ...E]);
      const total = subtotalAg - r.saving;
      if (!E.every((p) => meets(p, total))) continue; // not self-consistent
      if (!best || r.saving > best.saving) best = r;
    }
    solved = best ?? solve(uncond);
  }

  /* --------------------------- attribute savings to lines --------------------------- */

  const lineSavings: Map<string, { promo: ItemPromo; savings: number; units: number }>[] = lines.map(() => new Map());
  const addUse = (li: number, p: ItemPromo, savings: number, units: number) => {
    const e = lineSavings[li].get(p.id) ?? { promo: p, savings: 0, units: 0 };
    e.savings += savings;
    e.units += units;
    lineSavings[li].set(p.id, e);
  };
  for (const u of solved.uses) addUse(u.line, u.promo, u.saving, u.units);

  const lineFinal = lineCost.slice();
  lineSavings.forEach((mp, li) => mp.forEach((e) => (lineFinal[li] -= e.savings)));
  const afterPrimary = lineFinal.reduce((a, b) => a + b, 0);
  const condBasis = basis === 'regular' ? subtotalAg : afterPrimary;

  // stackable item percent promos: applied on top of the line's current price
  for (const p of stackAll) {
    if (p.rule !== 'percent' || !meets(p, condBasis)) continue;
    const idxs = [...new Set(p.productIds)].map((id) => lineIdxByProduct.get(id)).filter((i): i is number => i !== undefined);
    const totalSlots = idxs.reduce((a, i) => a + slots[i].length, 0);
    if (idxs.length === 0 || totalSlots < Math.max(1, p.minQty ?? 1)) continue;
    for (const li of idxs) {
      const sav = Math.round((lineFinal[li] * p.percent) / 100);
      if (sav <= 0) continue;
      lineFinal[li] -= sav;
      addUse(li, p, sav, slots[li].length);
    }
  }

  // basket-level promos
  const itemsTotal = lineFinal.reduce((a, b) => a + b, 0);
  const basketBasis = basis === 'regular' ? subtotalAg : itemsTotal;
  const basketPromos = basketAll.filter((p) => meets(p, basketBasis));
  const basketUses: BasketPromoUse[] = [];
  const bValue = (p: BasketPromo, base: number) =>
    p.rule === 'basket_percent' ? Math.round((base * p.percent) / 100) : Math.min(toAg(p.amount), base);
  const nonStack = basketPromos.filter((p) => !p.stackable);
  const stack = basketPromos.filter((p) => p.stackable);
  const chosen: BasketPromo[] = [];
  if (nonStack.length) {
    const best = nonStack.reduce((a, b) => (bValue(b, itemsTotal) > bValue(a, itemsTotal) ? b : a));
    if (bValue(best, itemsTotal) > 0) chosen.push(best);
  }
  chosen.push(...stack.filter((p) => p.rule === 'basket_percent'), ...stack.filter((p) => p.rule === 'basket_fixed'));
  let running = itemsTotal;
  for (const p of chosen) {
    const sav = bValue(p, running);
    if (sav <= 0) continue;
    running -= sav;
    basketUses.push({ promoId: p.id, label: p.label, clubOnly: !!p.clubId, savings: fromAg(sav) });
  }
  const total = running;

  const resultLines: PricedLineResult[] = lines.map((l, i) => {
    const promosUsed: LinePromoUse[] = [...lineSavings[i].values()].map((e) => ({
      promoId: e.promo.id,
      label: e.promo.label,
      clubOnly: !!e.promo.clubId,
      savings: fromAg(e.savings),
      units: e.units,
    }));
    return { ...l, regularTotal: fromAg(lineCost[i]), finalTotal: fromAg(lineFinal[i]), promos: promosUsed };
  });

  let clubSavings = basketUses.filter((b) => b.clubOnly).reduce((a, b) => a + toAg(b.savings), 0);
  for (const r of resultLines) for (const u of r.promos) if (u.clubOnly) clubSavings += toAg(u.savings);

  return {
    lines: resultLines,
    basketPromos: basketUses,
    subtotal: fromAg(subtotalAg),
    savings: fromAg(subtotalAg - total),
    clubSavings: fromAg(clubSavings),
    total: fromAg(total),
    optimal: !budget.truncated,
    statesExplored: budget.states,
  };
}
