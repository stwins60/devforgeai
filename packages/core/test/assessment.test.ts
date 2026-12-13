import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DevForgeEngine } from '../src/engine/engine.js';
import { MockProvider } from '../src/providers/mock.js';
import { LocalStore } from '../src/storage/store.js';
import { BUILTIN_TASKS } from '../src/assessment/bank.js';
import { activeAssessment, findTask, listTasks, parseTestOutput, passedTaskIds, startAssessment, submitAssessment } from '../src/assessment/assess.js';
import { buildProfiles } from '../src/competency/profile.js';
import { makeRepo, testEnv } from './helpers.js';

function engineFor(files: Record<string, string> = { 'a.js': 'x' }, overrides = {}) {
  const root = makeRepo(files);
  const env = testEnv({ DEVFORGE_PROVIDER: 'mock' });
  return new DevForgeEngine({ cwd: root, env, overrides, store: new LocalStore(env.DEVFORGE_HOME), provider: new MockProvider() });
}

for (const task of BUILTIN_TASKS) {
  test(`built-in task ${task.id}: starter fails, reference passes, tests cannot be edited`, async () => {
    const engine = engineFor();
    const all = listTasks(engine.workspace.root).tasks;
    let a = startAssessment(engine, findTask(all, task.id)!);
    // Editing the tests to pass trivially does not help: they are restored before validation.
    for (const name of Object.keys(task.tests)) writeFileSync(join(a.dir, name), "import { test } from 'node:test'; test('ok', () => {});\n");
    const fail = await submitAssessment(engine);
    assert.ok(fail.score < 1, `starter should fail (${fail.passed}/${fail.passed + fail.failed})`);
    assert.equal(fail.method, 'tap');
    a = startAssessment(engine, findTask(all, task.id)!);
    for (const [name, content] of Object.entries(task.reference)) writeFileSync(join(a.dir, name), content);
    const pass = await submitAssessment(engine);
    assert.equal(pass.score, 1, `${pass.run.stdout}\n${pass.run.stderr}`);
    assert.ok(passedTaskIds(engine).has(task.id));
    const ev = engine.store.allEvidence().filter((e) => e.source === 'independent');
    assert.equal(ev.length, 2);
    assert.ok(ev.every((e) => e.evaluator === 'deterministic' && e.skill === task.skill));
    assert.equal(buildProfiles(engine.store.allEvidence()).find((p) => p.skill === task.skill)!.qualifyingEvidence, 2);
  });
}

test('an active assessment blocks solution help, even with --mode production or an old session', async () => {
  const engine = engineFor({ 'a.js': 'x' }, { mode: 'production' });
  const before = await engine.interact({ kind: 'ask', prompt: 'write a rate limiter' });
  assert.equal(before.modelCalled, true);
  startAssessment(engine, findTask(listTasks(engine.workspace.root).tasks, 'javascript')!);
  assert.equal(engine.currentMode(), 'assessment');
  const r = await engine.interact({ kind: 'ask', prompt: 'write a rate limiter' });
  assert.equal(r.modelCalled, false);
  const cont = await engine.interact({ kind: 'chat', prompt: 'just give me the code', session: before.session });
  assert.equal(cont.modelCalled, false);
  assert.throws(() => startAssessment(engine, findTask(listTasks(engine.workspace.root).tasks, 'security')!), /already in progress/);
});

test('repository tasks: validated schema, unknown skills rejected, validator needs approval', async () => {
  const engine = engineFor({
    'a.js': 'x',
    '.devforge/assessments/ok.yaml': 'id: repo-check\nskill: testing\ntitle: Make the suite pass\ninstructions: Fix the failing test.\nvalidate: node --version\n',
    '.devforge/assessments/bad.yaml': 'id: Bad\nskill: testing\n',
    '.devforge/assessments/unknown.yaml': 'id: repo-unknown\nskill: underwater-basket\ntitle: t\ninstructions: i\nvalidate: node --version\n',
  });
  const { tasks, warnings } = listTasks(engine.workspace.root, engine.taxonomy);
  assert.ok(tasks.some((t) => t.id === 'repo-check' && t.source.endsWith('ok.yaml')));
  assert.equal(warnings.length, 2);
  startAssessment(engine, findTask(tasks, 'repo-check')!);
  await assert.rejects(submitAssessment(engine), /non_interactive_unapproved/);
  assert.ok(activeAssessment(engine), 'still active after a denied validator');
  const r = await submitAssessment(engine, { approver: async () => true });
  assert.equal(r.method, 'exit_code');
  assert.equal(r.score, 1);
  assert.equal(activeAssessment(engine), undefined);
});

test('parseTestOutput understands TAP, unittest, pytest and exit codes', () => {
  assert.deepEqual(parseTestOutput('# pass 3\n# fail 1\n', 1), { passed: 3, failed: 1, score: 0.75, method: 'tap' });
  assert.equal(parseTestOutput('Ran 4 tests in 0.1s\n\nFAILED (failures=1, errors=1)\n', 1).score, 0.5);
  assert.equal(parseTestOutput('Ran 2 tests in 0.1s\n\nOK\n', 0).score, 1);
  assert.equal(parseTestOutput('===== 1 failed, 3 passed in 0.2s =====', 1).score, 0.75);
  assert.equal(parseTestOutput('whatever', 0).score, 1);
  assert.equal(parseTestOutput('whatever', 2).score, 0);
  assert.equal(parseTestOutput('# pass 9\n# fail 0', null).score, 1);
});
