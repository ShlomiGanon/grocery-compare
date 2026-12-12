import { z } from 'zod';
import type { ChainAdapter } from './adapters';
import type { TransparencyIngest } from './ingest';
import { SKIP_REASONS } from './parse';
import type { PromotionRepository } from './repo';

const Skipped = z.object(Object.fromEntries(SKIP_REASONS.map((k) => [k, z.number()])) as Record<(typeof SKIP_REASONS)[number], z.ZodNumber>);

/** the promotions ingest as /v1/health and /v1/status report it: counts and times only (no URLs, no file paths) */
export const TransparencyHealthSchema = z.object({
  maxAgeHours: z.number().describe('promotions from an older file are not applied'),
  lastRunDay: z.string().nullable().describe('Israel date of the last daily run in which every chain succeeded'),
  chains: z.array(
    z.object({
      chain: z.string(),
      chainId: z.string(),
      lastRun: z
        .object({
          startedAt: z.string(),
          finishedAt: z.string().nullable(),
          ok: z.boolean().describe('false: the chain failed as a whole; it keeps regular prices (clubData false) until a run succeeds'),
          stores: z.number().describe('branches inside the compared areas'),
          stored: z.number(),
          unchanged: z.number().describe('same file as last time (checksum), not parsed again'),
          failed: z.number(),
          kept: z.number().describe('promotions kept from the files parsed in this run'),
          skipped: Skipped.describe('promotions skipped per reason in this run (never approximated)'),
        })
        .nullable()
        .describe('null: no run since the API started'),
      stores: z.number().describe('DB stores with a promotions file'),
      failedStores: z.number(),
      newestFileAt: z.string().nullable(),
      oldestFileAt: z.string().nullable(),
      current: z.boolean().describe('the newest file is within maxAgeHours'),
      promotions: z.number().describe('promotion definitions stored'),
      items: z.number(),
      skipped: Skipped.describe('promotions skipped per reason, over the files stored now'),
    }),
  ),
});
export type TransparencyHealth = z.infer<typeof TransparencyHealthSchema>;

export async function transparencyStatus(
  d: { ingest: Pick<TransparencyIngest, 'lastReports'>; repo: PromotionRepository; adapters: Pick<ChainAdapter, 'key' | 'chainId'>[]; maxAgeHours: number; lastRunDay: () => string | null },
  now: Date,
): Promise<TransparencyHealth> {
  const summary = await d.repo.summary();
  const reports = d.ingest.lastReports();
  const zero = () => Object.fromEntries(SKIP_REASONS.map((k) => [k, 0])) as TransparencyHealth['chains'][number]['skipped'];
  return {
    maxAgeHours: d.maxAgeHours,
    lastRunDay: d.lastRunDay(),
    chains: d.adapters.map((a) => {
      const s = summary.find((x) => x.chainId === a.chainId);
      const r = reports.find((x) => x.chainId === a.chainId);
      const skipped = zero();
      for (const k of SKIP_REASONS) skipped[k] = s?.skipped[k] ?? 0;
      const newest = s?.newestPublishedAt ?? null;
      return {
        chain: a.key,
        chainId: a.chainId,
        lastRun: r ? { startedAt: r.startedAt, finishedAt: r.finishedAt, ok: r.ok, stores: r.stores, stored: r.stored, unchanged: r.unchanged, failed: r.failed, kept: r.kept, skipped: { ...zero(), ...r.skipped } } : null,
        stores: s?.stores ?? 0,
        failedStores: s?.failedStores ?? 0,
        newestFileAt: newest,
        oldestFileAt: s?.oldestPublishedAt ?? null,
        current: !!newest && now.getTime() - new Date(newest).getTime() <= d.maxAgeHours * 3_600_000,
        promotions: s?.promotions ?? 0,
        items: s?.items ?? 0,
        skipped,
      };
    }),
  };
}
