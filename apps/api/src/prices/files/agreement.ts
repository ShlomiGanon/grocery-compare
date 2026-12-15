import { agreementCheck, type AgreementPair, type CheckResult } from './fitness';
import type { PriceFileRepository } from './repo';

/**
 * The agreement check with PriceIL (fitness check C6, docs/PHASE11_LAYER1_DESIGN.md sections 6 and 12): never scheduled, run only on
 * the owner's word with `pnpm prices:agreement`. It takes up to n (store, barcode) pairs that PriceIL priced as exact and the store's
 * file lists, asks PriceIL for them once more, and compares. A dry run only plans: no PriceIL call, no write.
 */

export interface AgreementPlan {
  chainId: string;
  pairs: Array<{ storeId: string; productId: string; barcode: string; filePrice: number; cachedPrice: number; fetchedAt: string }>;
  /** the stores to ask, each with its products */
  stores: Array<{ storeId: string; productIds: string[] }>;
  /** PriceIL requests the check would send: one per store per batch of products */
  requests: number;
}

export function agreementPlan(repo: Pick<PriceFileRepository, 'agreementPairs'>, chainId: string, n: number, batchSize: number): AgreementPlan {
  const pairs = repo.agreementPairs(chainId, n);
  const byStore = new Map<string, string[]>();
  for (const p of pairs) (byStore.get(p.storeId) ?? byStore.set(p.storeId, []).get(p.storeId)!).push(p.productId);
  const stores = [...byStore].map(([storeId, productIds]) => ({ storeId, productIds }));
  const size = Math.max(1, batchSize);
  return { chainId, pairs, stores, requests: stores.reduce((a, s) => a + Math.ceil(s.productIds.length / size), 0) };
}

/** what PriceIL answers now for one product at one store */
export interface FreshPrice {
  productId: string;
  price: number | null;
  matchKind: 'exact' | 'name' | 'borrowed' | 'missing';
  itemCode: string | null;
}

export interface AgreementOutcome {
  plan: AgreementPlan;
  /** pairs PriceIL priced as exact again, under the same barcode: the ones compared */
  compared: Array<AgreementPair & { storeId: string; productId: string; barcode: string }>;
  /** pairs dropped: PriceIL no longer prices them as exact under that barcode, or the store did not answer */
  dropped: number;
  check: CheckResult & { median: number | null; withinShare: number };
}

/**
 * Runs the check: asks PriceIL for the planned pairs (`fetch`, one call per store), compares with the file prices, records one C6
 * result for the chain, and on a pass marks the chain as cleared for files (`agreement_passed_at`). The chain's source is not moved
 * here: the daily pass does that after its green streak (hysteresis). A failed check changes nothing but the record: C6 gates the
 * first switch only (section 6).
 */
export async function runAgreement(
  d: {
    repo: Pick<PriceFileRepository, 'recordFitness' | 'chainSourceOf' | 'setChainSource'>;
    fetch: (storeId: string, productIds: string[]) => Promise<FreshPrice[]>;
    now: () => Date;
  },
  plan: AgreementPlan,
): Promise<AgreementOutcome> {
  const fresh = new Map<string, FreshPrice>();
  for (const s of plan.stores) {
    try {
      for (const r of await d.fetch(s.storeId, s.productIds)) fresh.set(`${s.storeId}|${r.productId}`, r);
    } catch {
      /* the store's pairs count as dropped */
    }
  }
  const compared: AgreementOutcome['compared'] = [];
  for (const p of plan.pairs) {
    const f = fresh.get(`${p.storeId}|${p.productId}`);
    if (!f || f.matchKind !== 'exact' || f.price === null || !(f.price > 0) || f.itemCode !== p.barcode) continue;
    compared.push({ storeId: p.storeId, productId: p.productId, barcode: p.barcode, file: p.filePrice, priceil: f.price });
  }
  const check = agreementCheck(compared);
  const now = d.now();
  d.repo.recordFitness(null, plan.chainId, null, [check], now);
  if (check.passed) {
    const cur = d.repo.chainSourceOf(plan.chainId);
    if (!cur.agreementPassedAt) d.repo.setChainSource(plan.chainId, { servedFrom: cur.servedFrom, reason: cur.reason, passStreak: cur.passStreak, agreementPassedAt: now.toISOString(), pinned: cur.pinned }, now);
  }
  return { plan, compared, dropped: plan.pairs.length - compared.length, check };
}
