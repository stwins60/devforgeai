import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProfiles, band } from '../src/competency/profile.js';
import { detectSkills } from '../src/competency/taxonomy.js';
import { deterministicCoverage, extractJson, generateQuestions, gradeAnswer } from '../src/knowledge/verification.js';
import { MockProvider } from '../src/providers/mock.js';
import type { Evidence, Session } from '../src/storage/store.js';

const ev = (over: Partial<Evidence>): Evidence => ({
  id: 'ev', projectId: 'p', skill: 'terraform', source: 'verification', score: 0.8, confidence: 0.65, evaluator: 'model+rubric', timestamp: new Date().toISOString(), ...over,
});

test('bands', () => {
  assert.equal(band(0.1), 'foundational');
  assert.equal(band(0.3), 'developing');
  assert.equal(band(0.6), 'proficient');
  assert.equal(band(0.8), 'advanced');
  assert.equal(band(0.9), 'expert');
});

test('AI-assisted activity alone never produces a proficiency estimate', () => {
  const p = buildProfiles([ev({ source: 'ai_assisted', score: null, confidence: 0 }), ev({ source: 'ai_assisted', score: null, confidence: 0 })]);
  assert.equal(p[0]!.proficiency, 'not_assessed');
  assert.equal(p[0]!.aiAssistedActivity, 2);
});

test('AI-assisted activity does not change an evidence-based estimate', () => {
  const base = [ev({ score: 0.6 }), ev({ score: 0.6 })];
  const a = buildProfiles(base)[0]!;
  const b = buildProfiles([...base, ...Array.from({ length: 20 }, () => ev({ source: 'ai_assisted', score: null, confidence: 0 }))])[0]!;
  assert.equal(a.weightedScore, b.weightedScore);
  assert.equal(a.proficiency, b.proficiency);
});

test('fewer than two qualifying results is flagged as insufficient evidence', () => {
  assert.equal(buildProfiles([ev({})])[0]!.insufficientEvidence, true);
  assert.equal(buildProfiles([ev({}), ev({})])[0]!.insufficientEvidence, false);
});

test('skipped answers (score null) are not counted as failure', () => {
  const p = buildProfiles([ev({ score: 0.8 }), ev({ score: 0.8 }), ev({ score: null, confidence: 0 })])[0]!;
  assert.equal(p.qualifyingEvidence, 2);
  assert.equal(p.proficiency, 'advanced');
});

test('recent evidence outweighs old evidence', () => {
  const old = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const p = buildProfiles([ev({ score: 0.1, timestamp: old }), ev({ score: 0.1, timestamp: old }), ev({ score: 0.9 })])[0]!;
  assert.ok(p.weightedScore! > 0.7, String(p.weightedScore));
});

test('skill detection is keyword/extension based and explainable', () => {
  assert.equal(detectSkills('My pod is in CrashLoopBackOff')[0], 'kubernetes');
  assert.ok(detectSkills('create a terraform module for a VPC').includes('terraform'));
  assert.ok(detectSkills('explain', ['src/a.py']).includes('python'));
  assert.deepEqual(detectSkills('hello'), []);
});

test('extractJson tolerates fences and prose', () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('{"b":2} trailing'), { b: 2 });
  assert.throws(() => extractJson('no json here'));
});

test('deterministic coverage', () => {
  const q = { question: 'Why use a NAT gateway here?', type: 'short_answer' as const, skill: 'aws', rubric: ['x'], key_terms: ['NAT', 'private subnet'] };
  assert.equal(deterministicCoverage(q, 'The private subnet needs a NAT for egress').score, 1);
  assert.equal(deterministicCoverage(q, 'no idea').score, 0);
});

const session: Session = {
  id: 'ses_20261210_aaaaaaaa', projectId: '0123456789abcdef', kind: 'ask', title: 't', createdAt: '', updatedAt: '', provider: 'mock', model: 'm', promptVersion: 'x',
  policy: { mode: 'learning', level: 2, maxLevel: 6, reasons: [] },
  messages: [{ role: 'user', content: 'how do I design auth?', at: '' }, { role: 'assistant', content: 'consider tokens', at: '' }],
  context: { included: [], excluded: [] }, events: [], usage: { inputTokens: 0, outputTokens: 0 }, skills: ['security'],
};

test('verification round trip with schema validation', async () => {
  const p = new MockProvider();
  const qs = await generateQuestions(p, 'm', session, 2);
  assert.equal(qs.length, 2);
  const good = await gradeAnswer(p, 'm', qs[0]!, 'I would compare against the alternative of sessions; the trade-off is statelessness versus revocation, which matters for this project because of multiple services.');
  assert.ok(good.score! > 0.5);
  assert.equal(good.evaluator, 'model+rubric');
  const skipped = await gradeAnswer(p, 'm', qs[0]!, '');
  assert.equal(skipped.score, null);
});

test('confidence drops when model and deterministic grading disagree', async () => {
  const p = new MockProvider();
  const [q] = await generateQuestions(p, 'm', session, 1);
  // Long answer (mock model scores high) that uses none of the key terms (deterministic 0).
  const g = await gradeAnswer(p, 'm', q!, 'words '.repeat(60));
  assert.ok(Math.abs(g.modelScore! - g.deterministicScore) > 0.4);
  assert.equal(g.confidence, 0.35);
});

test('retention: due refreshes respect snoozes; the nudge is opt-out and daily', async () => {
  const { dueRefreshes, shouldNudge } = await import('../src/competency/retention.js');
  const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const profiles = buildProfiles([ev({ timestamp: old }), ev({ timestamp: old }), ev({ skill: 'git' })]);
  const due = dueRefreshes(profiles, { snoozedUntil: {} });
  assert.deepEqual(due.map((d) => d.skill), ['terraform'], 'git was just demonstrated, terraform is overdue');
  assert.ok(due[0]!.overdueDays > 0);
  const snoozed = dueRefreshes(profiles, { snoozedUntil: { terraform: new Date(Date.now() + 86_400_000).toISOString() } });
  assert.equal(snoozed.length, 0);
  assert.equal(shouldNudge({ snoozedUntil: {} }, due), true);
  assert.equal(shouldNudge({ snoozedUntil: {}, promptsOff: true }, due), false);
  assert.equal(shouldNudge({ snoozedUntil: {}, lastPromptAt: new Date().toISOString() }, due), false);
  assert.equal(shouldNudge({ snoozedUntil: {} }, []), false);
});
