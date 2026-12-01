import { writeFileSync } from 'node:fs';
import { createTestContext } from '../src/test/context';

const { app, close } = await createTestContext({ empty: true });
await app.ready();
const out = new URL('../../../docs/openapi.json', import.meta.url);
writeFileSync(out, JSON.stringify(app.swagger(), null, 2));
console.log('wrote', out.pathname);
await close();
