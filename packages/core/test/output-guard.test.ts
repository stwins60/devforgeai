import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OutputGuard, guardText, PARTIAL_MAX_LINES } from '../src/assistance/output-guard.js';
import type { AssistanceLevel } from '../src/assistance/modes.js';

const SAMPLE = [
  'Intro with `inline code` kept.',
  '```ts',
  'const secretSauce = 1;',
  '```',
  'Middle text.',
  '```pseudocode',
  'loop over items',
  '```',
  '```text',
  'plain output',
  '```',
  'End.',
  '',
].join('\n');

function streamed(level: AssistanceLevel, text: string, chunk: number): string {
  const g = new OutputGuard(level);
  let out = '';
  for (let i = 0; i < text.length; i += chunk) out += g.push(text.slice(i, i + chunk));
  return out + g.end();
}

test('level 2 withholds code and pseudocode but keeps prose, inline code and text fences', () => {
  const { text, stats } = guardText(2, SAMPLE);
  assert.ok(!text.includes('secretSauce'));
  assert.ok(!text.includes('loop over items'));
  assert.ok(text.includes('plain output'));
  assert.ok(text.includes('`inline code`'));
  assert.ok(text.includes('Middle text.') && text.includes('End.'));
  assert.equal(stats.withheldBlocks, 2);
  assert.match(text, /withheld at assistance level 2/);
});

test('level 4 allows pseudocode only', () => {
  const { text, stats } = guardText(4, SAMPLE);
  assert.ok(!text.includes('secretSauce'));
  assert.ok(text.includes('loop over items'));
  assert.equal(stats.withheldBlocks, 1);
});

test('level 5 truncates long code blocks', () => {
  const body = Array.from({ length: PARTIAL_MAX_LINES + 10 }, (_, i) => `line${i}`).join('\n');
  const { text, stats } = guardText(5, '```js\n' + body + '\n```\nafter\n');
  assert.ok(text.includes(`line${PARTIAL_MAX_LINES - 1}`));
  assert.ok(!text.includes(`line${PARTIAL_MAX_LINES + 5}`));
  assert.equal(stats.truncatedBlocks, 1);
  assert.ok(text.includes('after'));
});

test('level 6 passes everything unchanged', () => {
  assert.equal(guardText(6, SAMPLE).text, SAMPLE);
});

test('streaming in tiny chunks gives the same result as one chunk', () => {
  for (const level of [1, 2, 4, 5] as AssistanceLevel[]) {
    const whole = guardText(level, SAMPLE).text;
    for (const size of [1, 2, 3, 7]) assert.equal(streamed(level, SAMPLE, size), whole, `level ${level} chunk ${size}`);
  }
});

test('an unterminated fence at level 2 never leaks its content', () => {
  const { text } = guardText(2, 'hi\n```python\nprint("leak")\nmore');
  assert.ok(!text.includes('leak'));
});

test('tilde fences and longer backtick fences are handled', () => {
  const { text } = guardText(2, '~~~go\nfunc x() {}\n~~~\n````ts\nconst y = 1\n```\nstill code\n````\nok\n');
  assert.ok(!text.includes('func x'));
  assert.ok(!text.includes('const y'));
  assert.ok(!text.includes('still code'));
  assert.ok(text.includes('ok'));
});
