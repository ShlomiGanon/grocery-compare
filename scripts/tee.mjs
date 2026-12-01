// Copies stdin to stdout (live console) and appends it to a log file: `server 2>&1 | node scripts/tee.mjs logs/x.log`
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const file = process.argv[2];
mkdirSync(dirname(file), { recursive: true });
const out = createWriteStream(file, { flags: 'a' });
process.stdin.on('data', (chunk) => {
  process.stdout.write(chunk);
  out.write(chunk);
});
process.stdin.on('end', () => out.end());
