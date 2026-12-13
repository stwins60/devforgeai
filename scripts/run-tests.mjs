// Cross-platform `node --test <dir>/*<suffix>`: cmd.exe doesn't expand globs, and Node 20's test
// runner doesn't either, so list the files here. Usage: node run-tests.mjs <dir> <suffix>
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const [dir, suffix] = process.argv.slice(2);
if (!dir || !suffix) {
  console.error('usage: node scripts/run-tests.mjs <dir> <suffix>');
  process.exit(2);
}
const files = readdirSync(dir).filter((f) => f.endsWith(suffix)).sort().map((f) => join(dir, f));
if (files.length === 0) {
  console.error(`No ${suffix} files in ${dir}`);
  process.exit(1);
}
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(r.status ?? 1);
