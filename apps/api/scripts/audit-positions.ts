import { auditPositions } from '../src/audit/positions';
import { loadEnv } from '../src/config/env';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrate';
import { KyselyStoreRepository } from '../src/repos/stores';

// Checks every placed store against the place its city label refers to (see src/audit/positions.ts for how labels such as
// "רמות" are disambiguated). Read-only.
//   pnpm --filter @grocery/api audit:positions            summary + outliers + labels resolved through context
//   pnpm --filter @grocery/api audit:positions --json     the full report as JSON
//   exit code 1 when there are outliers (usable in CI against a synced database)
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}
const env = loadEnv();
const handle = openDatabase(env.DATABASE_PATH);
migrate(handle.raw);
try {
  const report = auditPositions(await new KyselyStoreRepository(handle.db).allStores());
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`${report.total} stores: ${report.counts.ok} ok, ${report.counts['ok-context']} ok via context, ${report.counts.outlier} outliers, ${report.counts.unverifiable} unverifiable, ${report.unlocated} with no location (not audited)`);
    for (const c of report.contextLabels) console.log(`  label "${c.label}" -> ${c.reference} (${c.stores} stores; streets: ${c.evidence.join(', ')})`);
    const out = report.rows.filter((r) => r.verdict === 'outlier');
    if (out.length) console.log('\noutliers (km from reference > allowed):');
    for (const r of out) console.log(`  ${r.id}  ${r.km} km > ${r.allowedKm}  | ${r.name} | label "${r.city}" -> ${r.reference} (${r.basis})`);
    const unv = report.rows.filter((r) => r.verdict === 'unverifiable');
    if (unv.length) console.log(`\nunverifiable (no reference place known): ${[...new Set(unv.map((r) => r.city))].join(', ')}`);
  }
  process.exitCode = report.counts.outlier ? 1 : 0;
} finally {
  await handle.close();
}
