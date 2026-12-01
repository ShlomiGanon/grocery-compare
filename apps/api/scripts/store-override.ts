import { loadEnv } from '../src/config/env';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrate';
import { KyselyStoreRepository } from '../src/repos/stores';

// Fix a bad store location by hand. The override wins over every geocoder result and survives every sync.
//   pnpm --filter @grocery/api store-override set <storeId> <lat> <lng> [note]
//   pnpm --filter @grocery/api store-override clear <storeId>
//   pnpm --filter @grocery/api store-override list
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}
const [cmd, storeId, latArg, lngArg, ...note] = process.argv.slice(2);
const env = loadEnv();
const handle = openDatabase(env.DATABASE_PATH);
migrate(handle.raw);
const stores = new KyselyStoreRepository(handle.db);

try {
  if (cmd === 'set' && storeId && latArg && lngArg) {
    const lat = Number(latArg);
    const lng = Number(lngArg);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error('lat/lng must be valid coordinates');
    await stores.setOverride(storeId, lat, lng, note.join(' ') || undefined);
    console.log(`override set for store ${storeId}: ${lat}, ${lng}`);
  } else if (cmd === 'clear' && storeId) {
    await stores.clearOverride(storeId);
    console.log(`override cleared for store ${storeId}; the next sync restores the geocoded location`);
  } else if (cmd === 'list') {
    for (const [id, p] of await stores.getOverrides()) console.log(`${id}: ${p.lat}, ${p.lng}`);
  } else {
    console.log('usage: store-override set <storeId> <lat> <lng> [note] | clear <storeId> | list');
    process.exitCode = 1;
  }
} finally {
  await handle.close();
}
