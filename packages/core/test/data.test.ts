import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LocalStore, type Session } from '../src/storage/store.js';
import { DevForgeEngine } from '../src/engine/engine.js';
import { MockProvider } from '../src/providers/mock.js';
import { makeRepo, tempDir, testEnv } from './helpers.js';

const PID = '0123456789abcdef';
function session(id: string): Session {
  const at = new Date().toISOString();
  return {
    id, projectId: PID, kind: 'ask', title: 't', createdAt: at, updatedAt: at, provider: 'mock', model: 'm', promptVersion: 'p',
    policy: { mode: 'learning', level: 2, maxLevel: 6, reasons: [] }, messages: [], context: { included: [], excluded: [] }, events: [],
    usage: { inputTokens: 0, outputTokens: 0 }, skills: [],
  };
}
const idFor = (daysAgo: number, hex: string) => {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return `ses_${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}_${hex}`;
};

test('pruneSessions deletes by the date in the id and never early', () => {
  const store = new LocalStore(tempDir());
  store.registerProject({ id: PID, root: '/x', name: 'x' });
  store.saveSession(session(idFor(40, 'aaaaaaaa')));
  store.saveSession(session(idFor(0, 'bbbbbbbb')));
  store.saveSession(session(idFor(1, 'cccccccc')));
  assert.equal(store.pruneSessions(new Date(Date.now() - 30 * 86_400_000)), 1);
  assert.deepEqual(store.listSessions(PID).map((s) => s.id.slice(-8)).sort(), ['bbbbbbbb', 'cccccccc']);
  // A 1-day retention keeps yesterday's session (its day is not wholly older than 24h ago).
  assert.equal(store.pruneSessions(new Date(Date.now() - 1 * 86_400_000)), 0);
});

test('export contains sessions and evidence; purgeProject and purgeAll delete them', () => {
  const home = tempDir();
  const store = new LocalStore(home);
  store.registerProject({ id: PID, root: '/x', name: 'x' });
  store.saveSession(session(idFor(0, 'dddddddd')));
  store.addEvidence({ id: 'ev_1', projectId: PID, skill: 'git', source: 'verification', score: 1, confidence: 0.5, evaluator: 'deterministic', timestamp: new Date().toISOString() });
  writeFileSync(join(home, 'credentials.json'), '{"token":"secret-token"}');
  const dump = store.exportAll();
  assert.equal(dump.projects[0]!.sessions.length, 1);
  assert.equal(dump.projects[0]!.evidence.length, 1);
  assert.ok(!JSON.stringify(dump).includes('secret-token'), 'credentials are never exported');
  store.purgeProject(PID);
  assert.equal(store.listSessions(PID).length, 0);
  assert.equal(store.allEvidence().length, 0);
  mkdirSync(join(home, 'checkpoints'), { recursive: true });
  store.purgeAll();
  assert.ok(!existsSync(join(home, 'projects')) && !existsSync(join(home, 'checkpoints')));
  assert.ok(existsSync(join(home, 'credentials.json')), 'login is kept');
});

test('retention is honoured from user config only, and applied when the engine starts', () => {
  const root = makeRepo({ 'a.ts': 'x', '.devforge/config.yaml': 'version: 1\ndata:\n  session_retention_days: 1\n' });
  const env = testEnv({ DEVFORGE_PROVIDER: 'mock' });
  const store = new LocalStore(env.DEVFORGE_HOME);
  let engine = new DevForgeEngine({ cwd: root, env, store, provider: new MockProvider() });
  assert.equal(engine.config.data.sessionRetentionDays, undefined);
  assert.ok(engine.config.warnings.some((w) => w.includes('Ignored data.*')));
  const pid = engine.workspace.projectId;
  const old = { ...session(idFor(10, 'eeeeeeee')), projectId: pid };
  store.saveSession(old);
  writeFileSync(join(env.DEVFORGE_HOME!, 'config.yaml'), 'version: 1\ndata:\n  session_retention_days: 7\n');
  engine = new DevForgeEngine({ cwd: root, env, store, provider: new MockProvider() });
  assert.equal(engine.config.data.sessionRetentionDays, 7);
  assert.equal(store.getSession(pid, old.id), undefined);
});
