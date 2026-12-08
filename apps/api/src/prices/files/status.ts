import { z } from 'zod';
import type { PriceFileRepository } from './repo';

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** the price-file ingestion (Phase 11 Layer 1) as /v1/health and /v1/status report it: counts, times and check ids only (no URLs, no paths) */
export const PriceFilesHealthSchema = z.object({
  mode: z.enum(['off', 'shadow', 'on']).describe('PRICE_FILES_MODE: shadow = ingested and checked, the comparison stays on PriceIL'),
  chains: z.array(
    z.object({
      chain: z.string(),
      chainId: z.string(),
      servedFrom: z.enum(['files', 'priceil']).describe('the source the checks give the chain (in shadow mode: the source it would have)'),
      since: z.string().nullable().describe('when the chain last changed source (null: never checked)'),
      reason: z.string().nullable().describe("why PriceIL: the failing check ids, 'agreement-pending' until C6 has passed, or the hysteresis wait"),
      pinned: z.boolean().describe('the owner fixed the source; the checks do not move it'),
      failingChecks: z.array(z.string()).describe("failing chain-level checks of the newest pass (C5 is a warning only)"),
      agreement: z.object({ checkedAt: z.string(), passed: z.boolean(), medianDiff: z.number().nullable() }).nullable().describe('the newest agreement check with PriceIL (C6); null: never run'),
      stores: z.number().describe('DB stores holding prices from the chain\'s files'),
      storesOnFiles: z.number().describe('of those, stores the store-level checks keep on files'),
      lastFullAt: z.string().nullable().describe('publish time of the newest applied full price file'),
      lastDeltaAt: z.string().nullable().describe('publish time of the newest applied hourly price file'),
      meantForFiles: z.boolean().describe('PRICE_FILES_MODE=on and the chain is cleared for files (C6 passed, not pinned): on PriceIL it makes health degraded'),
      shadow: z
        .object({ pairs: z.number(), medianDiff: z.number().nullable(), within5pct: z.number().nullable() })
        .describe("file price vs. PriceIL's cached exact price for the same store and barcode (no PriceIL call): pairs compared, median relative difference, share within 5 %"),
    }),
  ),
});
export type PriceFilesHealth = z.infer<typeof PriceFilesHealthSchema>;

export function priceFilesStatus(
  d: { repo: Pick<PriceFileRepository, 'chainSourceOf' | 'chainSummary' | 'failingChecks' | 'lastAgreement' | 'shadowDiffs'>; chains: Array<{ key: string; chainId: string }>; mode: 'off' | 'shadow' | 'on' },
): PriceFilesHealth {
  return {
    mode: d.mode,
    chains: d.chains.map((c) => {
      const src = d.repo.chainSourceOf(c.chainId);
      const sum = d.repo.chainSummary(c.chainId);
      const agreement = d.repo.lastAgreement(c.chainId);
      const diffs = d.repo.shadowDiffs(c.chainId);
      const med = median(diffs);
      return {
        chain: c.key,
        chainId: c.chainId,
        servedFrom: src.servedFrom,
        since: src.since,
        reason: src.reason,
        pinned: src.pinned,
        failingChecks: d.repo.failingChecks(c.chainId).filter((id) => id !== 'C5'),
        agreement: agreement ? { checkedAt: agreement.checkedAt, passed: agreement.passed, medianDiff: agreement.value } : null,
        stores: sum.stores,
        storesOnFiles: sum.storesOnFiles,
        lastFullAt: sum.lastFullAt,
        lastDeltaAt: sum.lastDeltaAt,
        meantForFiles: d.mode === 'on' && !!src.agreementPassedAt && !(src.pinned && src.servedFrom === 'priceil'),
        shadow: { pairs: diffs.length, medianDiff: med === null ? null : r4(med), within5pct: diffs.length ? r4(diffs.filter((x) => x <= 0.05 + 1e-9).length / diffs.length) : null },
      };
    }),
  };
}

/** a chain meant to be on files that is served from PriceIL makes /v1/health degraded (design note section 7) */
export const priceFilesTrouble = (h: PriceFilesHealth | null) => !!h?.chains.some((c) => c.meantForFiles && c.servedFrom === 'priceil');
