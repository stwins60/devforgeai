/**
 * Built-in independent tasks with deterministic validators (node:test, no network, no dependencies).
 * `files` are the developer's to edit; `tests` are restored from this bank before validation, so editing
 * the tests cannot change the result. `kind: 'debugging'` tasks are the local debugging simulator.
 */
export interface BuiltinTask {
  id: string;
  skill: string;
  kind: 'exercise' | 'debugging';
  title: string;
  /** Shown when the task starts. For debugging tasks this is the incident report. */
  instructions: string;
  files: Record<string, string>;
  tests: Record<string, string>;
  validate: string;
  /** Used by DevForge's own tests to prove the task is solvable. Never shown to the developer. */
  reference: Record<string, string>;
}

const VALIDATE = (f: string) => `node --test --test-reporter=tap ${f}`;

export const BUILTIN_TASKS: readonly BuiltinTask[] = [
  {
    id: 'js-rate-limiter',
    skill: 'javascript',
    kind: 'exercise',
    title: 'Fixed-window rate limiter',
    instructions: `Implement createLimiter({ limit, windowMs }) in limiter.mjs.
It returns allow(key, now): true while \`key\` has made fewer than \`limit\` calls in the current window
(windows start at multiples of windowMs), false otherwise. Keys are independent.`,
    files: {
      'limiter.mjs': `export function createLimiter({ limit, windowMs }) {
  // TODO: return a function allow(key, now) -> boolean
  return function allow(key, now) {
    throw new Error('not implemented');
  };
}
`,
    },
    tests: {
      'limiter.test.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from './limiter.mjs';

test('allows up to the limit in a window', () => {
  const allow = createLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(allow('a', 0), true);
  assert.equal(allow('a', 10), true);
  assert.equal(allow('a', 20), false);
});
test('a new window resets the count', () => {
  const allow = createLimiter({ limit: 1, windowMs: 1000 });
  assert.equal(allow('a', 999), true);
  assert.equal(allow('a', 999), false);
  assert.equal(allow('a', 1000), true);
});
test('keys are independent', () => {
  const allow = createLimiter({ limit: 1, windowMs: 1000 });
  assert.equal(allow('a', 0), true);
  assert.equal(allow('b', 0), true);
  assert.equal(allow('a', 1), false);
});
`,
    },
    validate: VALIDATE('limiter.test.mjs'),
    reference: {
      'limiter.mjs': `export function createLimiter({ limit, windowMs }) {
  const seen = new Map();
  return function allow(key, now) {
    const w = Math.floor(now / windowMs);
    const cur = seen.get(key);
    const count = cur && cur.w === w ? cur.n : 0;
    if (count >= limit) return false;
    seen.set(key, { w, n: count + 1 });
    return true;
  };
}
`,
    },
  },
  {
    id: 'js-parse-duration',
    skill: 'javascript',
    kind: 'exercise',
    title: 'Parse a duration string',
    instructions: `Implement parseDuration(text) in duration.mjs: "1h30m" → 5400000, "45s" → 45000, "2d" → 172800000,
"1h 5m 3s" (spaces allowed) → 3903000. Units: d, h, m, s, ms. Throw a RangeError on anything else, including "" and "5x".`,
    files: {
      'duration.mjs': `export function parseDuration(text) {
  // TODO
  throw new Error('not implemented');
}
`,
    },
    tests: {
      'duration.test.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from './duration.mjs';

test('single units', () => {
  assert.equal(parseDuration('45s'), 45000);
  assert.equal(parseDuration('2d'), 172800000);
  assert.equal(parseDuration('250ms'), 250);
});
test('combined units and spaces', () => {
  assert.equal(parseDuration('1h30m'), 5400000);
  assert.equal(parseDuration('1h 5m 3s'), 3903000);
});
test('rejects invalid input', () => {
  for (const bad of ['', '5x', 'h', '1.5.2h', 'abc']) assert.throws(() => parseDuration(bad), RangeError, bad);
});
`,
    },
    validate: VALIDATE('duration.test.mjs'),
    reference: {
      'duration.mjs': `const UNIT = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 };
export function parseDuration(text) {
  const s = String(text).replace(/\\s+/g, '');
  if (!/^(\\d+(ms|d|h|m|s))+$/.test(s)) throw new RangeError('invalid duration: ' + text);
  let total = 0;
  for (const [, n, u] of s.matchAll(/(\\d+)(ms|d|h|m|s)/g)) total += Number(n) * UNIT[u];
  return total;
}
`,
    },
  },
  {
    id: 'sec-escape-html',
    skill: 'security',
    kind: 'exercise',
    title: 'Escape untrusted text for HTML',
    instructions: `Implement escapeHtml(text) in escape.mjs so that untrusted text can be placed inside HTML element
content and double- or single-quoted attribute values without executing script. Do not double-escape
when called once; non-string input should be converted with String().`,
    files: {
      'escape.mjs': `export function escapeHtml(text) {
  // TODO
  return text;
}
`,
    },
    tests: {
      'escape.test.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml } from './escape.mjs';

test('escapes the five significant characters', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(escapeHtml("it's"), 'it&#39;s');
  assert.equal(escapeHtml('a & b'), 'a &amp; b');
});
test('ampersand first (no double escaping of its own output)', () => {
  assert.equal(escapeHtml('&lt;'), '&amp;lt;');
});
test('non-strings', () => {
  assert.equal(escapeHtml(42), '42');
  assert.equal(escapeHtml(null), 'null');
});
`,
    },
    validate: VALIDATE('escape.test.mjs'),
    reference: {
      'escape.mjs': `const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => MAP[c]);
}
`,
    },
  },
  {
    id: 'debug-cart-total',
    skill: 'debugging',
    kind: 'debugging',
    title: 'Checkout totals are wrong',
    instructions: `INCIDENT REPORT (simulated)
Customers report wrong checkout totals since yesterday's release:
  - a cart with 3 × £0.10 shows £0.30000000000000004 in the receipt email
  - a 10% discount code applied to a £50 cart charges £5 instead of £45
  - an empty cart throws "Cannot read properties of undefined"
The code is in cart.mjs. Find the causes and fix them so the regression tests pass.
Work in pence internally; total() returns a number of pounds rounded to 2 decimals.`,
    files: {
      'cart.mjs': `// Cart service (simulated production code).
export function total(items, discountPercent = 0) {
  let sum = items[0].price * items[0].qty;
  for (let i = 1; i < items.length; i++) sum += items[i].price * items[i].qty;
  const discount = sum * (discountPercent / 100);
  return discount;
}
`,
    },
    tests: {
      'cart.test.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { total } from './cart.mjs';

test('sums without floating-point drift', () => {
  assert.equal(total([{ price: 0.1, qty: 3 }]), 0.3);
});
test('discount reduces the total', () => {
  assert.equal(total([{ price: 50, qty: 1 }], 10), 45);
});
test('empty cart is zero', () => {
  assert.equal(total([]), 0);
});
test('multiple lines', () => {
  assert.equal(total([{ price: 1.99, qty: 2 }, { price: 0.01, qty: 1 }]), 3.99);
});
`,
    },
    validate: VALIDATE('cart.test.mjs'),
    reference: {
      'cart.mjs': `export function total(items, discountPercent = 0) {
  let pence = 0;
  for (const it of items) pence += Math.round(it.price * 100) * it.qty;
  const discounted = Math.round(pence * (1 - discountPercent / 100));
  return discounted / 100;
}
`,
    },
  },
  {
    id: 'debug-async-batch',
    skill: 'debugging',
    kind: 'debugging',
    title: 'Batch job reports success before work finishes',
    instructions: `INCIDENT REPORT (simulated)
The nightly import job logs "imported 0 records" and exits, yet rows appear in the database minutes later.
Occasionally a failed record is never reported. The job calls importAll(records, save) in batch.mjs.
Fix importAll so it resolves only after every save() has finished, returns the number saved,
and rejects if any save() rejects.`,
    files: {
      'batch.mjs': `// Import job (simulated production code).
export async function importAll(records, save) {
  let count = 0;
  records.forEach(async (r) => {
    await save(r);
    count++;
  });
  return count;
}
`,
    },
    tests: {
      'batch.test.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importAll } from './batch.mjs';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

test('waits for every save and returns the count', async () => {
  const saved = [];
  const n = await importAll([1, 2, 3], async (r) => { await delay(5); saved.push(r); });
  assert.equal(n, 3);
  assert.deepEqual(saved.sort(), [1, 2, 3]);
});
test('rejects when a save fails', async () => {
  await assert.rejects(importAll([1, 2], async (r) => { await delay(1); if (r === 2) throw new Error('boom'); }), /boom/);
});
test('empty input', async () => {
  assert.equal(await importAll([], async () => {}), 0);
});
`,
    },
    validate: VALIDATE('batch.test.mjs'),
    reference: {
      'batch.mjs': `export async function importAll(records, save) {
  await Promise.all(records.map((r) => save(r)));
  return records.length;
}
`,
    },
  },
];
