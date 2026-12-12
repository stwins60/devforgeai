import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideAssistance, escalate } from '../src/assistance/policy.js';
import { DevForgeError } from '../src/errors.js';

const base = { allowUserOverride: true, orgPolicy: { version: 1 as const } };

test('mode defaults', () => {
  assert.equal(decideAssistance({ ...base, mode: 'learning' }).level, 2);
  assert.equal(decideAssistance({ ...base, mode: 'guided' }).level, 3);
  assert.equal(decideAssistance({ ...base, mode: 'production' }).level, 6);
});

test('independent and assessment never allow solution model calls, even when level 6 is requested', () => {
  for (const mode of ['independent', 'assessment'] as const) {
    const d = decideAssistance({ ...base, mode, requestedLevel: 6 });
    assert.equal(d.level, 0);
    assert.equal(d.allowModelCall, false);
    assert.equal(d.clamped, true);
  }
});

test('learning mode lets the developer request a complete solution (no indefinite withholding)', () => {
  const d = decideAssistance({ ...base, mode: 'learning', requestedLevel: 6 });
  assert.equal(d.level, 6);
  assert.equal(d.allowModelCall, true);
});

test('organisation cap clamps any request', () => {
  const d = decideAssistance({ ...base, orgPolicy: { version: 1, max_assistance_level: 3 }, mode: 'production', requestedLevel: 6 });
  assert.equal(d.level, 3);
  assert.equal(d.maxLevel, 3);
  assert.ok(d.reasons.some((r) => r.includes('organisation')));
});

test('organisation-forbidden mode is refused', () => {
  assert.throws(() => decideAssistance({ ...base, orgPolicy: { version: 1, forbidden_modes: ['production'] }, mode: 'production' }), DevForgeError);
});

test('overrides can be disabled by project config', () => {
  assert.throws(() => decideAssistance({ ...base, allowUserOverride: false, mode: 'learning', requestedLevel: 6 }), /disabled/);
});

test('demonstrated proficiency reduces friction but heavy AI use never lowers assistance', () => {
  assert.equal(decideAssistance({ ...base, mode: 'learning', demonstratedProficiency: 'advanced' }).level, 3);
  assert.equal(decideAssistance({ ...base, mode: 'learning', demonstratedProficiency: 'foundational' }).level, 2);
});

test('escalate steps by one and respects the ceiling', () => {
  assert.equal(escalate(2, 6), 3);
  assert.equal(escalate(6, 6), 6);
  assert.equal(escalate(1, 2, 6), 2);
});
