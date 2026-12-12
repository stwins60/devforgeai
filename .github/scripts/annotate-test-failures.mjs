// Turn failing TAP blocks from `node --test` into GitHub error annotations, so
// failures are visible on the run summary (and via the public checks API).
import { readFileSync } from 'node:fs';

const lines = readFileSync(process.argv[2] ?? 'test.log', 'utf8').split('\n');
const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
let emitted = 0;
for (let i = 0; i < lines.length && emitted < 10; i++) {
  const m = /^(\s*)not ok \d+ - (.*)$/.exec(lines[i]);
  if (!m) continue;
  const block = [];
  for (let j = i + 1; j < lines.length && block.length < 40; j++) {
    if (/^\s*\.\.\.\s*$/.test(lines[j])) break;
    block.push(lines[j]);
  }
  // Skip parent "not ok" lines that only say a subtest failed.
  if (block.some((l) => /failureType: 'subtestsFailed'/.test(l))) continue;
  console.log(`::error title=${esc(m[2]).replace(/[,:]/g, ' ')}::${esc(block.join('\n'))}`);
  emitted++;
}
