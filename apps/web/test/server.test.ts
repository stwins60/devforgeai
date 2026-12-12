import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStore, type Session } from '@devforge/core';
import { startDashboard, type DashboardHandle } from '../src/index.js';

const PID = '0123456789abcdef';
const SID = 'ses_20261210_aaaaaaaa';
const SID2 = 'ses_20261210_bbbbbbbb';
let dash: DashboardHandle;
let store: LocalStore;

function session(id: string, over: Partial<Session> = {}): Session {
  const at = new Date().toISOString();
  return {
    id, projectId: PID, kind: 'ask', title: '<img src=x onerror=alert(1)>', createdAt: at, updatedAt: at, provider: 'mock', model: 'mock-1', promptVersion: 'v',
    policy: { mode: 'learning', level: 2, maxLevel: 6, reasons: ['learning mode default level 2'] },
    messages: [{ role: 'user', content: 'q', at }, { role: 'assistant', content: 'a\n```ts\nx\n```', at }],
    context: { included: [{ path: 'src/a.ts', tokens: 10, redactions: 1 }], excluded: [{ path: '.env', reason: 'sensitive' }] },
    events: [{ type: 'guard.withheld', at, data: { withheldBlocks: 2 } }, { type: 'hint.escalated', at }],
    usage: { inputTokens: 100, outputTokens: 20 }, skills: ['security'], ...over,
  };
}

before(async () => {
  store = new LocalStore(mkdtempSync(join(tmpdir(), 'devforge-web-')));
  store.registerProject({ id: PID, root: '/nonexistent/demo', name: 'demo' });
  store.saveSession(session(SID));
  store.saveSession(session(SID2, { kind: 'review', policy: { mode: 'production', level: 6, maxLevel: 6, reasons: [] }, events: [] }));
  store.setMode(PID, 'learning');
  const ts = new Date().toISOString();
  store.addEvidence({ id: 'ev1', projectId: PID, skill: 'security', source: 'verification', score: 0.8, confidence: 0.65, evaluator: 'model+rubric', timestamp: ts });
  store.addEvidence({ id: 'ev2', projectId: PID, skill: 'security', source: 'verification', score: null, confidence: 0, evaluator: 'deterministic', timestamp: ts });
  store.addEvidence({ id: 'ev3', projectId: PID, skill: 'security', source: 'ai_assisted', score: null, confidence: 0, evaluator: 'none', timestamp: ts });
  store.audit({ at: ts, projectId: PID, tool: 'shell', argv: ['npm', 'test'], risk: 'moderate', decision: 'allow', reason: 'allowlist:npm test', exitCode: 0 });
  store.audit({ at: ts, projectId: PID, tool: 'shell', argv: ['git', 'push'], risk: 'high', decision: 'deny', reason: 'non_interactive_unapproved' });
  dash = await startDashboard({ store });
});
after(() => dash.close());

interface Res { status: number; headers: Record<string, string | string[] | undefined>; body: string; json: () => any }
function call(path: string, opts: { method?: string; token?: string | null; host?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${dash.port}` };
    const token = opts.token === undefined ? dash.token : opts.token;
    if (token) headers.authorization = `Bearer ${token}`;
    const req = request({ host: '127.0.0.1', port: dash.port, path, method: opts.method ?? 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('url binds loopback and carries the token only in the fragment', () => {
  assert.match(dash.url, /^http:\/\/127\.0\.0\.1:\d+\/#token=[A-Za-z0-9_-]{43}$/);
  assert.ok(!dash.url.includes('?'));
});

test('refuses non-loopback hosts at startup', async () => {
  await assert.rejects(startDashboard({ host: '0.0.0.0' as never, store }));
});

test('API requires the bearer token', async () => {
  assert.equal((await call('/api/overview', { token: null })).status, 401);
  assert.equal((await call('/api/overview', { token: 'wrong' })).status, 401);
  assert.equal((await call('/api/overview', { token: dash.token + 'x' })).status, 401);
  assert.equal((await call('/api/overview')).status, 200);
});

test('Host header must be our loopback listener (DNS rebinding defence)', async () => {
  assert.equal((await call('/api/overview', { host: 'evil.example' })).status, 403);
  assert.equal((await call('/', { host: `evil.example:${dash.port}` })).status, 403);
  assert.equal((await call('/api/overview', { host: `localhost:${dash.port}` })).status, 200);
});

test('security headers on pages and API', async () => {
  for (const path of ['/', '/api/overview']) {
    const r = await call(path);
    assert.match(String(r.headers['content-security-policy']), /default-src 'self'/);
    assert.doesNotMatch(String(r.headers['content-security-policy']), /unsafe-inline|unsafe-eval/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['access-control-allow-origin'], undefined);
  }
});

test('static assets are served; no inline script in the page', async () => {
  const page = await call('/', { token: null });
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-type']), /text\/html/);
  assert.match(page.body, /<script src="\/app\.js" defer><\/script>/);
  assert.doesNotMatch(page.body, /<script>(?!<)/);
  assert.equal((await call('/app.js', { token: null })).status, 200);
  assert.equal((await call('/app.css', { token: null })).status, 200);
});

test('path traversal and unknown static paths are refused', async () => {
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/static/../../package.json', '/dist/src/server.js', '/%2e%2e%2fpackage.json', '/app.js%2f..%2f..%2fpackage.json']) {
    const r = await call(p, { token: null });
    assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
    assert.doesNotMatch(r.body, /"name":\s*"@devforge/);
  }
});

test('overview shape', async () => {
  const j = (await call('/api/overview')).json();
  assert.deepEqual(j.totals, { projects: 1, sessions: 2, evidence: 3, qualifyingEvidence: 1, aiAssistedActivity: 1 });
  assert.equal(j.projects[0].mode, 'learning');
  assert.equal(j.projects[0].modeSource, 'set');
  assert.equal(j.projects[0].rootExists, false);
  assert.equal(j.recentSessions.length, 2);
  assert.equal(j.recentSessions[0].projectName, 'demo');
});

test('skills shape: skipped answers and AI-assisted activity are not scored', async () => {
  const [p] = (await call('/api/skills')).json().profiles;
  assert.equal(p.skill, 'security');
  assert.equal(p.qualifyingEvidence, 1);
  assert.equal(p.aiAssistedActivity, 1);
  assert.equal(p.insufficientEvidence, true);
});

test('sessions list and detail', async () => {
  const list = (await call(`/api/projects/${PID}/sessions`)).json();
  assert.equal(list.sessions.length, 2);
  assert.equal(list.sessions.find((s: { id: string }) => s.id === SID).withheldBlocks, 2);
  const d = (await call(`/api/projects/${PID}/sessions/${SID}`)).json();
  assert.equal(d.session.id, SID);
  assert.equal(d.session.title, '<img src=x onerror=alert(1)>', 'data returned verbatim as JSON; the UI renders it as text');
});

test('invalid or unknown ids return 404 without creating anything', async () => {
  for (const p of [`/api/projects/ffffffffffffffff/sessions`, `/api/projects/../sessions`, `/api/projects/${PID}/sessions/nope`, `/api/projects/${PID}/sessions/ses_20261210_cccccccc`, '/api/nope']) {
    assert.equal((await call(p)).status, 404, p);
  }
  assert.equal(store.listProjects().length, 1, 'no directories created for unknown projects');
});

test('insights are descriptive counts', async () => {
  const j = (await call('/api/insights')).json();
  assert.equal(j.sessions, 2);
  assert.deepEqual(j.modeDistribution, { learning: 1, production: 1 });
  assert.equal(j.levelDistribution['2'], 1);
  assert.equal(j.levelDistribution['6'], 1);
  assert.equal(j.guard.withheldBlocks, 2);
  assert.equal(j.hintEscalations, 1);
  assert.deepEqual(j.verification, { answered: 1, skipped: 1, averageScore: 0.8 });
  assert.ok(!('dependencyScore' in j));
});

test('audit: newest first, limit respected', async () => {
  const j = (await call('/api/audit?limit=1')).json();
  assert.equal(j.total, 2);
  assert.equal(j.records.length, 1);
  assert.deepEqual(j.records[0].argv, ['git', 'push']);
  assert.equal((await call('/api/audit?limit=abc')).json().records.length, 2);
});

test('only DELETE on a session mutates; it needs the token; other methods are rejected', async () => {
  assert.equal((await call(`/api/projects/${PID}/sessions/${SID2}`, { method: 'DELETE', token: null })).status, 401);
  assert.equal((await call(`/api/projects/${PID}/sessions/${SID2}`, { method: 'PUT' })).status, 405);
  assert.equal((await call(`/api/projects/${PID}/sessions`, { method: 'DELETE' })).status, 405);
  assert.equal((await call('/api/overview', { method: 'POST' })).status, 404);
  const del = await call(`/api/projects/${PID}/sessions/${SID2}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal(store.getSession(PID, SID2), undefined);
  assert.equal((await call(`/api/projects/${PID}/sessions/${SID2}`, { method: 'DELETE' })).status, 404);
});

test('container mode: accepts the published host port, still enforces token and Host', async () => {
  const c = await startDashboard({ store, container: { publishedPort: 4777 } });
  try {
    assert.match(c.url, /^http:\/\/127\.0\.0\.1:4777\/#token=/);
    const get = (host: string, token: string | null = c.token) =>
      new Promise<number>((resolve, reject) => {
        const headers: Record<string, string> = { host };
        if (token) headers.authorization = `Bearer ${token}`;
        const req = request({ host: '127.0.0.1', port: c.port, path: '/api/overview', headers }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    assert.equal(await get('localhost:4777'), 200);
    assert.equal(await get(`127.0.0.1:${c.port}`), 200); // in-container healthcheck
    assert.equal(await get('localhost:4777', null), 401);
    assert.equal(await get('evil.example:4777'), 403);
  } finally {
    await c.close();
  }
});

test('container mode rejects an invalid published port', async () => {
  await assert.rejects(startDashboard({ store, container: { publishedPort: 0 } }));
  await assert.rejects(startDashboard({ store, container: { publishedPort: 70000 } }));
});
