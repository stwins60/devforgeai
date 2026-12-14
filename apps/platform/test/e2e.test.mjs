// End-to-end tests against a running platform (docker compose up db platform).
//   DEVFORGE_PLATFORM_URL=http://localhost:3000 node --test apps/platform/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, statSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.DEVFORGE_PLATFORM_URL ?? 'http://localhost:3000';
const ORIGIN = new URL(BASE).origin;
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'cli', 'dist', 'src', 'index.js');
const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const PASSWORD = 'correct horse battery';

async function req(path, { method = 'GET', form, json, cookie, token, origin = ORIGIN, headers: extra = {} } = {}) {
  const headers = { ...extra };
  let body;
  if (form) {
    body = new URLSearchParams(form).toString();
    headers['content-type'] = 'application/x-www-form-urlencoded';
  }
  if (json !== undefined) {
    body = JSON.stringify(json);
    headers['content-type'] = 'application/json';
  }
  if (origin && method !== 'GET') headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(new URL(path, BASE), { method, headers, body, redirect: 'manual' });
  const text = await res.text();
  const setCookie = res.headers.getSetCookie();
  const sess = setCookie.find((c) => c.startsWith('devforge_session='));
  return {
    status: res.status,
    location: res.headers.get('location') ?? '',
    headers: res.headers,
    text,
    json: () => JSON.parse(text),
    setCookie: sess,
    cookie: sess ? sess.split(';')[0] : undefined,
  };
}

async function signup(email, name = 'Ada Tester') {
  return req('/auth/signup', { method: 'POST', form: { name, email, password: PASSWORD, confirm: PASSWORD, next: '/dashboard' } });
}

test('landing page renders with auth calls to action and security headers', async () => {
  const r = await req('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /Stay an engineer/);
  assert.match(r.text, /href="\/signup"/);
  assert.match(r.text, /href="\/login"/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
});

test('login and signup pages render forms', async () => {
  const l = await req('/login');
  assert.equal(l.status, 200);
  assert.match(l.text, /action="\/auth\/login"/);
  assert.match(l.text, /autoComplete="current-password"|autocomplete="current-password"/);
  const s = await req('/signup');
  assert.equal(s.status, 200);
  assert.match(s.text, /action="\/auth\/signup"/);
});

test('dashboard requires login', async () => {
  const r = await req('/dashboard');
  assert.ok([303, 307, 308].includes(r.status), `status ${r.status}`);
  assert.match(r.location, /\/login\?next=%2Fdashboard|\/login\?next=\/dashboard/);
});

test('signup: cross-origin posts are rejected (CSRF)', async () => {
  const r = await req('/auth/signup', { method: 'POST', origin: 'https://evil.example', form: { name: 'x', email: `x${run}@ex.com`, password: PASSWORD, confirm: PASSWORD } });
  assert.equal(r.status, 403);
  const r2 = await req('/auth/signup', { method: 'POST', origin: null, form: { name: 'x', email: `x${run}@ex.com`, password: PASSWORD, confirm: PASSWORD } });
  assert.equal(r2.status, 403, 'no Origin and no Sec-Fetch-Site must be rejected');
  const r3 = await req('/auth/signup', { method: 'POST', origin: 'null', headers: { 'sec-fetch-site': 'cross-site' }, form: { name: 'x', email: `x${run}@ex.com`, password: PASSWORD, confirm: PASSWORD } });
  assert.equal(r3.status, 403, 'Origin: null from another site must be rejected');
});

test('signup: browsers sending Origin: null on same-origin posts are accepted', async () => {
  // Real browsers send `Origin: null` under some referrer policies; Sec-Fetch-Site vouches for them.
  const r = await req('/auth/signup', { method: 'POST', origin: 'null', headers: { 'sec-fetch-site': 'same-origin' }, form: { name: 'x', email: `n${run}@ex.com`, password: 'short', confirm: 'short' } });
  assert.equal(r.status, 303);
  assert.match(r.location, /error=password_short/);
  const page = await fetch(new URL('/signup', BASE));
  assert.equal(page.headers.get('referrer-policy'), 'same-origin', 'no-referrer makes browsers send Origin: null');
});

test('signup: validation errors redirect back with a reason', async () => {
  const short = await req('/auth/signup', { method: 'POST', form: { name: 'A', email: `s${run}@ex.com`, password: 'short', confirm: 'short' } });
  assert.equal(short.status, 303);
  assert.match(short.location, /\/signup\?error=password_short/);
  assert.equal(short.setCookie, undefined);
  const mismatch = await req('/auth/signup', { method: 'POST', form: { name: 'A', email: `s${run}@ex.com`, password: PASSWORD, confirm: PASSWORD + 'x' } });
  assert.match(mismatch.location, /error=mismatch/);
  const email = await req('/auth/signup', { method: 'POST', form: { name: 'A', email: 'not-an-email', password: PASSWORD, confirm: PASSWORD } });
  assert.match(email.location, /error=email/);
});

test('signup → dashboard → logout → session is dead → login again', async () => {
  const email = `Ada.${run}@Example.com`;
  const s = await signup(email);
  assert.equal(s.status, 303);
  assert.equal(new URL(s.location).pathname, '/dashboard');
  assert.ok(s.setCookie, 'session cookie set');
  assert.match(s.setCookie, /HttpOnly/i);
  assert.match(s.setCookie, /SameSite=lax/i);
  assert.match(s.setCookie, /Path=\//);

  const dash = await req('/dashboard', { cookie: s.cookie });
  assert.equal(dash.status, 200);
  assert.match(dash.text, /Welcome, (<!-- -->)?Ada Tester/);
  assert.match(dash.text, /Connect your CLI/);
  assert.match(dash.text, /action="\/auth\/logout"/);

  // Logged-in users are sent away from the login page.
  const lp = await req('/login', { cookie: s.cookie });
  assert.ok([303, 307].includes(lp.status));

  // Duplicate email (case-insensitive) is refused.
  const dup = await signup(email.toLowerCase());
  assert.match(dup.location, /error=exists/);

  const out = await req('/auth/logout', { method: 'POST', cookie: s.cookie });
  assert.equal(out.status, 303);
  assert.match(out.location, /\/\?signed_out=1$/);
  assert.match(out.setCookie ?? '', /devforge_session=;/);
  const after = await req('/dashboard', { cookie: s.cookie });
  assert.ok([303, 307].includes(after.status), 'old cookie no longer works after logout');

  const bad = await req('/auth/login', { method: 'POST', form: { email, password: 'wrong password!!' } });
  assert.match(bad.location, /\/login\?error=invalid/);
  assert.equal(bad.setCookie, undefined);
  const unknown = await req('/auth/login', { method: 'POST', form: { email: `nobody${run}@ex.com`, password: PASSWORD } });
  assert.match(unknown.location, /\/login\?error=invalid/, 'same message for unknown accounts');

  const ok = await req('/auth/login', { method: 'POST', form: { email, password: PASSWORD, next: '/dashboard' } });
  assert.equal(ok.status, 303);
  assert.ok(ok.cookie);
  assert.equal((await req('/dashboard', { cookie: ok.cookie })).status, 200);
});

test('logout is POST-only and same-origin', async () => {
  const s = await signup(`csrf.${run}@ex.com`);
  const cross = await req('/auth/logout', { method: 'POST', cookie: s.cookie, origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
  assert.equal((await req('/dashboard', { cookie: s.cookie })).status, 200, 'still logged in');
  const get = await req('/auth/logout', { cookie: s.cookie });
  assert.equal(get.status, 405);
});

test('no open redirect through next=', async () => {
  const email = `redir.${run}@ex.com`;
  await signup(email);
  for (const next of ['//evil.example/x', 'https://evil.example', '/\\evil.example']) {
    const r = await req('/auth/login', { method: 'POST', form: { email, password: PASSWORD, next } });
    assert.equal(new URL(r.location).origin, ORIGIN, `next=${next}`);
    assert.equal(new URL(r.location).pathname, '/dashboard');
  }
});

test('login is throttled per account after repeated failures', async () => {
  const email = `rate.${run}@ex.com`;
  await signup(email);
  let last;
  for (let i = 0; i < 11; i++) last = await req('/auth/login', { method: 'POST', form: { email, password: 'wrong password!!' } });
  assert.match(last.location, /error=rate/);
  const right = await req('/auth/login', { method: 'POST', form: { email, password: PASSWORD } });
  assert.match(right.location, /error=rate/, 'even the right password is refused while throttled');
});

test('device login → sync → dashboard → revoke', async () => {
  const s = await signup(`device.${run}@ex.com`, 'Device User');
  const start = await req('/api/v1/auth/device', { method: 'POST', json: { clientName: 'test CLI' } });
  assert.equal(start.status, 200);
  const d = start.json();
  assert.match(d.userCode, /^[A-Z]{4}-[A-Z]{4}$/);
  assert.equal(d.verificationUri, `${ORIGIN}/device`);

  const pending = await req('/api/v1/auth/token', { method: 'POST', json: { deviceCode: d.deviceCode } });
  assert.equal(pending.json().error, 'authorization_pending');

  // Approval page requires login and shows the requesting client.
  const anon = await req(`/device?code=${d.userCode}`);
  assert.ok([303, 307].includes(anon.status));
  const page = await req(`/device?code=${d.userCode}`, { cookie: s.cookie });
  assert.match(page.text, /test CLI/);

  const crossApprove = await req('/device/approve', { method: 'POST', cookie: s.cookie, origin: 'https://evil.example', form: { code: d.userCode, decision: 'approve' } });
  assert.equal(crossApprove.status, 403);
  const approve = await req('/device/approve', { method: 'POST', cookie: s.cookie, form: { code: d.userCode.toLowerCase().replace('-', ''), decision: 'approve' } });
  assert.match(approve.location, /result=approved/);

  await new Promise((r) => setTimeout(r, 3100));
  const tok = await req('/api/v1/auth/token', { method: 'POST', json: { deviceCode: d.deviceCode } });
  assert.equal(tok.status, 200);
  const { accessToken } = tok.json();
  assert.match(accessToken, /^dfp_/);
  const again = await req('/api/v1/auth/token', { method: 'POST', json: { deviceCode: d.deviceCode } });
  assert.equal(again.json().error, 'expired_token', 'device code is single-use');

  const me = await req('/api/v1/me', { token: accessToken });
  assert.equal(me.json().email, `device.${run}@ex.com`);

  const at = new Date().toISOString();
  const payload = {
    projects: [{ id: '0123456789abcdef', name: 'demo-repo' }],
    sessions: [{
      id: 'ses_20261210_aaaaaaaa', projectId: '0123456789abcdef', kind: 'ask', title: 'Why does the retry loop leak?', createdAt: at, updatedAt: at,
      policy: { mode: 'learning', level: 2, maxLevel: 6, reasons: [] }, messages: [], context: { included: [], excluded: [] }, events: [], skills: ['security'],
    }],
    evidence: [
      { id: 'ev_20261210_aaaaaaaa', projectId: '0123456789abcdef', skill: 'security', source: 'verification', score: 0.8, confidence: 0.65, evaluator: 'model+rubric', timestamp: at },
      { id: 'ev_20261210_bbbbbbbb', projectId: '0123456789abcdef', skill: 'security', source: 'verification', score: 0.7, confidence: 0.65, evaluator: 'model+rubric', timestamp: at },
    ],
  };
  assert.equal((await req('/api/v1/sync', { method: 'POST', json: payload })).status, 401);
  assert.equal((await req('/api/v1/sync', { method: 'POST', json: { projects: 'nope' }, token: accessToken })).status, 400);
  const sync = await req('/api/v1/sync', { method: 'POST', json: payload, token: accessToken });
  assert.equal(sync.status, 200, sync.text);
  assert.deepEqual(sync.json(), { projects: 1, sessions: 1, evidence: 2 });
  assert.equal((await req('/api/v1/sync', { method: 'POST', json: payload, token: accessToken })).status, 200, 'idempotent');

  const dash = await req('/dashboard', { cookie: s.cookie });
  assert.match(dash.text, /Why does the retry loop leak\?/);
  assert.match(dash.text, /demo-repo/);
  assert.match(dash.text, /test CLI/);
  assert.doesNotMatch(dash.text, /Connect your CLI/);

  // Another user can't see it.
  const other = await signup(`other.${run}@ex.com`);
  assert.doesNotMatch((await req('/dashboard', { cookie: other.cookie })).text, /retry loop leak/);

  const revoke = await req('/api/v1/auth/revoke', { method: 'POST', token: accessToken });
  assert.equal(revoke.status, 200);
  assert.equal((await req('/api/v1/me', { token: accessToken })).status, 401);
});

test('device login can be denied', async () => {
  const s = await signup(`deny.${run}@ex.com`);
  const d = (await req('/api/v1/auth/device', { method: 'POST', json: {} })).json();
  await req('/device/approve', { method: 'POST', cookie: s.cookie, form: { code: d.userCode, decision: 'deny' } });
  const r = await req('/api/v1/auth/token', { method: 'POST', json: { deviceCode: d.deviceCode } });
  assert.equal(r.json().error, 'access_denied');
});

test('CLI: devforge login → sync → logout against the platform', { skip: !existsSync(CLI) && 'CLI not built' }, async () => {
  const s = await signup(`cli.${run}@ex.com`, 'CLI User');
  const home = mkdtempSync(join(tmpdir(), 'devforge-platform-cli-'));
  // A local session to sync.
  const pid = 'fedcba9876543210';
  mkdirSync(join(home, 'projects', pid, 'sessions'), { recursive: true });
  writeFileSync(join(home, 'projects', pid, 'project.json'), JSON.stringify({ id: pid, root: '/home/someone/secret-path', name: 'cli-proj', createdAt: new Date().toISOString() }));
  const at = new Date().toISOString();
  writeFileSync(join(home, 'projects', pid, 'sessions', 'ses_20261210_cccccccc.json'), JSON.stringify({
    id: 'ses_20261210_cccccccc', projectId: pid, kind: 'explain', title: 'Explain the cache layer', createdAt: at, updatedAt: at, provider: 'mock', model: 'm', promptVersion: 'v',
    policy: { mode: 'guided', level: 3, maxLevel: 6, reasons: [] }, messages: [{ role: 'user', content: 'TOP-SECRET-QUESTION', at }], context: { included: [], excluded: [] }, events: [], usage: { inputTokens: 0, outputTokens: 0 }, skills: [],
  }));
  const env = { ...process.env, DEVFORGE_HOME: home, DEVFORGE_CREDENTIAL_STORE: 'file', CI: '1' };

  const cli = (args) => new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env });
    let out = '', err = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (err += b));
    p.on('close', (code) => resolve({ code, out, err }));
  });

  // login: read the code from stderr, approve it in the "browser", wait for the CLI to finish.
  const login = spawn(process.execPath, [CLI, 'login', '--url', BASE, '--json'], { env });
  let err = '', out = '';
  login.stdout.on('data', (b) => (out += b));
  const code = await new Promise((resolve, reject) => {
    login.stderr.on('data', (b) => {
      err += b;
      const m = /confirm this code: (?:\x1b\[[0-9;]*m)?([A-Z]{4}-[A-Z]{4})/.exec(err);
      if (m) resolve(m[1]);
    });
    login.on('close', () => reject(new Error(`login exited early: ${err}`)));
  });
  await req('/device/approve', { method: 'POST', cookie: s.cookie, form: { code, decision: 'approve' } });
  const exit = await new Promise((r) => login.on('close', r));
  assert.equal(exit, 0, err);
  assert.equal(JSON.parse(out).email, `cli.${run}@ex.com`);
  const credFile = join(home, 'credentials.json');
  if (process.platform !== 'win32') assert.equal(statSync(credFile).mode & 0o777, 0o600);

  const dry = await cli(['sync', '--dry-run', '--json']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(JSON.parse(dry.out).sessions, 1);

  // Model settings chosen on the website are applied to the CLI's user config by sync.
  const { token: cliToken } = JSON.parse(readFileSync(credFile, 'utf8'));
  assert.deepEqual((await req('/api/v1/settings', { token: cliToken })).json(), { settings: null, preferences: null });
  assert.equal((await req('/api/v1/settings')).status, 401);
  const saveGemini = await req('/settings/save', { method: 'POST', cookie: s.cookie, form: { provider: 'gemini', model: 'gemini-2.5-pro', baseUrl: 'https://ignored.example' } });
  assert.match(saveGemini.location, /saved=1/);
  const api = (await req('/api/v1/settings', { token: cliToken })).json().settings;
  assert.deepEqual({ provider: api.provider, model: api.model, baseUrl: api.baseUrl }, { provider: 'gemini', model: 'gemini-2.5-pro', baseUrl: null }, 'baseUrl is dropped for non-Azure providers');

  const sync = await cli(['sync', '--json']);
  assert.equal(sync.code, 0, sync.err);
  const synced = JSON.parse(sync.out);
  assert.deepEqual({ ...synced, url: undefined, settings: undefined }, { synced: true, url: undefined, projects: 1, sessions: 1, evidence: 0, transcripts: false, settings: undefined, preferences: { status: 'none' }, org: { status: 'none' } });
  assert.equal(synced.settings.status, 'applied');
  const userConfig = readFileSync(join(home, 'config.yaml'), 'utf8');
  assert.match(userConfig, /provider: gemini/);
  assert.match(userConfig, /model: gemini-2\.5-pro/);
  assert.equal(JSON.parse((await cli(['sync', '--json'])).out).settings.status, 'unchanged');
  const az = await req('/settings/save', { method: 'POST', cookie: s.cookie, form: { provider: 'azure', model: 'my-gpt', baseUrl: 'https://my-res.openai.azure.com/openai/v1/' } });
  assert.match(az.location, /saved=1/);
  assert.equal(JSON.parse((await cli(['sync', '--no-settings', '--json'])).out).settings, null, '--no-settings leaves config alone');
  assert.match(readFileSync(join(home, 'config.yaml'), 'utf8'), /provider: gemini/);
  assert.equal(JSON.parse((await cli(['sync', '--json'])).out).settings.status, 'applied');
  assert.match(readFileSync(join(home, 'config.yaml'), 'utf8'), /base_url: https:\/\/my-res\.openai\.azure\.com\/openai\/v1\n/);
  // Preferences chosen on the website are applied too; fields left on "Not set" leave local values alone.
  const pref = await req('/settings/preferences', { method: 'POST', cookie: s.cookie, form: { defaultMode: 'learning', defaultLevel: '2', verification: '', sessionRetentionDays: '60' } });
  assert.match(pref.location, /saved=preferences/);
  const prefSync = JSON.parse((await cli(['sync', '--json'])).out).preferences;
  assert.deepEqual(prefSync, { status: 'applied', changed: ['assistance.default_mode=learning', 'assistance.default_level=2', 'data.session_retention_days=60'] });
  const withPrefs = readFileSync(join(home, 'config.yaml'), 'utf8');
  assert.match(withPrefs, /default_mode: learning/);
  assert.match(withPrefs, /session_retention_days: 60/);
  assert.doesNotMatch(withPrefs, /verification/);
  const dash = await req('/dashboard', { cookie: s.cookie });
  assert.match(dash.text, /Explain the cache layer/);
  assert.doesNotMatch(dash.text, /secret-path/, 'project roots are never uploaded');

  const logout = await cli(['logout', '--json']);
  assert.equal(logout.code, 0, logout.err);
  assert.equal(JSON.parse(logout.out).revokedOnServer, true);
  assert.equal(existsSync(credFile), false);
  const after = await cli(['sync', '--json']);
  assert.equal(after.code, 3, 'not_authenticated after logout');
});

test('settings: login required, validation, CSRF, and only Azure hostnames for the Azure endpoint', async () => {
  const anon = await req('/settings');
  assert.ok([303, 307].includes(anon.status));
  assert.match(anon.location, /\/login\?next=%2Fsettings|\/login\?next=\/settings/);
  const s = await signup(`settings.${run}@ex.com`);
  const page = await req('/settings', { cookie: s.cookie });
  assert.equal(page.status, 200);
  for (const label of ['Anthropic', 'OpenAI', 'Azure AI Foundry', 'Groq', 'Google Gemini']) assert.match(page.text, new RegExp(label));
  assert.match(page.text, /GROQ_API_KEY/);
  assert.doesNotMatch(page.text, /type="password"/, 'no API key field: keys never go to the server');

  const post = (form, opts = {}) => req('/settings/save', { method: 'POST', cookie: s.cookie, form, ...opts });
  assert.equal((await post({ provider: 'groq', model: 'llama-3.3-70b-versatile' }, { origin: 'https://evil.example' })).status, 403);
  assert.match((await post({ provider: 'openai-compatible', model: 'x' })).location, /error=provider/);
  assert.match((await post({ provider: 'groq', model: 'has spaces' })).location, /error=model/);
  for (const bad of ['', 'http://my.openai.azure.com/openai/v1', 'https://evil.example/openai/v1', 'https://openai.azure.com.evil.example/v1', 'https://user:pw@r.openai.azure.com/v1']) {
    assert.match((await post({ provider: 'azure', model: 'dep', baseUrl: bad })).location, /error=azure_endpoint/, bad);
  }
  // A model from another provider's family is caught at save time, not later as "model not found".
  for (const [provider, model] of [['openai', 'claude-opus-5-5'], ['anthropic', 'gpt-5'], ['groq', 'gemini-2.5-pro'], ['gemini', 'claude-sonnet-5-5']]) {
    assert.match((await post({ provider, model })).location, /error=model_provider/, `${provider} + ${model}`);
  }
  const mismatchPage = await req('/settings?error=model_provider', { cookie: s.cookie });
  assert.match(mismatchPage.text, /belongs to a different provider/);
  assert.match((await post({ provider: 'azure', model: 'claude-opus-5-5', baseUrl: 'https://r.services.ai.azure.com/openai/v1' })).location, /saved=1/, 'Azure deployment names are free-form');
  assert.match((await post({ provider: 'groq', model: 'llama-3.3-70b-versatile' })).location, /saved=1/);
  const visible = (html) => html.replace(/<!-- -->/g, ''); // React text-boundary markers
  assert.match(visible((await req('/settings', { cookie: s.cookie })).text), /groq \/ llama-3\.3-70b-versatile/);
  assert.match(visible((await req('/dashboard', { cookie: s.cookie })).text), /groq \/ llama-3\.3-70b-versatile/);
  assert.doesNotMatch(page.text, /href="[^"]* [^"]*"/, 'no links with spaces (malformed hrefs)');

  // Preferences: CSRF, whitelisted values only, assessment never a default, empty = not set.
  const pref = (form, opts = {}) => req('/settings/preferences', { method: 'POST', cookie: s.cookie, form, ...opts });
  assert.equal((await pref({ defaultMode: 'learning' }, { origin: 'https://evil.example' })).status, 403);
  assert.ok([303, 307].includes((await req('/settings/preferences', { method: 'POST', form: { defaultMode: 'learning' } })).status), 'login required');
  assert.match((await pref({ defaultMode: 'assessment' })).location, /error=pref_defaultMode/);
  assert.match((await pref({ defaultLevel: '7' })).location, /error=pref_defaultLevel/);
  assert.match((await pref({ defaultLevel: '-1' })).location, /error=pref_defaultLevel/);
  assert.match((await pref({ verification: 'always' })).location, /error=pref_verification/);
  assert.match((await pref({ sessionRetentionDays: '0' })).location, /error=pref_sessionRetentionDays/);
  assert.match((await pref({ sessionRetentionDays: '1e3' })).location, /error=pref_sessionRetentionDays/);
  assert.match((await pref({ defaultMode: 'pair', defaultLevel: '', verification: 'on_request', sessionRetentionDays: '' })).location, /saved=preferences/);
  const saved = await req('/settings', { cookie: s.cookie });
  assert.match(saved.text, /<option value="pair" selected="">/);
  assert.match(saved.text, /Save preferences/);
});

async function deviceToken(cookie) {
  const d = (await req('/api/v1/auth/device', { method: 'POST', json: { clientName: 'org test' } })).json();
  await req('/device/approve', { method: 'POST', cookie, form: { code: d.userCode, decision: 'approve' } });
  await new Promise((r) => setTimeout(r, 3100));
  return (await req('/api/v1/auth/token', { method: 'POST', json: { deviceCode: d.deviceCode } })).json().accessToken;
}

function evidenceFor(i, skill) {
  const at = new Date().toISOString();
  const h = (n) => `${i}${n}`.padStart(8, '0');
  return {
    projects: [{ id: '00000000000000a' + i, name: 'p' }],
    sessions: [],
    evidence: [
      { id: `ev_20261213_${h(1)}`, projectId: '00000000000000a' + i, skill, source: 'verification', score: 0.8, confidence: 0.7, evaluator: 'model+rubric', timestamp: at },
      { id: `ev_20261213_${h(2)}`, projectId: '00000000000000a' + i, skill, source: 'verification', score: 0.75, confidence: 0.7, evaluator: 'model+rubric', timestamp: at },
    ],
  };
}

test('organisations: create, invite, join, roles, policy distribution, k-anonymous insights, leave, delete', async () => {
  const visible = (html) => html.replace(/<!-- -->/g, '');
  const anon = await req('/org');
  assert.ok([303, 307].includes(anon.status));
  const [owner, m1, m2, m3] = await Promise.all(['owner', 'm1', 'm2', 'm3'].map((n) => signup(`org-${n}.${run}@ex.com`, `Org ${n}`)));
  const post = (cookie, path, form = {}, opts = {}) => req(path, { method: 'POST', cookie, form, ...opts });

  assert.match((await req('/org', { cookie: owner.cookie })).text, /Create an organisation/);
  assert.equal((await post(owner.cookie, '/org/create', { name: 'Acme' }, { origin: 'https://evil.example' })).status, 403, 'CSRF');
  assert.match((await post(owner.cookie, '/org/create', { name: '' })).location, /error=name/);
  assert.match((await post(owner.cookie, '/org/create', { name: 'Acme Eng', share: 'on' })).location, /created=1/);
  assert.match((await post(owner.cookie, '/org/create', { name: 'Second' })).location, /error=already_member/, 'one org per user');

  // Invite codes are shown once and stored hashed; members join with them.
  const inv = await post(owner.cookie, '/org/invite');
  const code = decodeURIComponent(/invite=([^&]+)/.exec(inv.location)[1]);
  assert.match(code, /^dfi_[A-Za-z0-9_-]{32}$/);
  assert.match((await post(m1.cookie, '/org/join', { code: 'dfi_' + 'x'.repeat(32) })).location, /error=invite/);
  for (const m of [m1, m2, m3]) assert.match((await post(m.cookie, '/org/join', { code, share: 'on' })).location, /joined=1/);
  assert.match((await post(m1.cookie, '/org/invite')).location, /error=not_admin/, 'members cannot invite');
  assert.match((await post(m1.cookie, '/org/policy', { policy: 'max_assistance_level: 6' })).location, /error=not_admin/, 'members cannot change policy');
  const memberPage = visible((await req('/org', { cookie: m1.cookie })).text);
  assert.match(memberPage, /Acme Eng/);
  assert.doesNotMatch(memberPage, /org-m2\./, 'members do not see other members’ emails');
  assert.doesNotMatch(memberPage, /Team insights/);

  // Policy: validated before saving; the CLI token endpoint returns it.
  assert.match((await post(owner.cookie, '/org/policy', { policy: 'max_assistance_level: 9' })).location, /error=policy/);
  assert.match((await post(owner.cookie, '/org/policy', { policy: 'shell_execution: sometimes' })).location, /error=policy/);
  assert.match((await post(owner.cookie, '/org/policy', { policy: 'version: 1\nmax_assistance_level: 3\nforbidden_modes: [production]\n' })).location, /policy_saved=1/);

  const [tOwner, t1, t2, t3] = await Promise.all([owner, m1, m2, m3].map((s) => deviceToken(s.cookie)));
  assert.equal((await req('/api/v1/org')).status, 401);
  const api = (await req('/api/v1/org', { token: t1 })).json();
  assert.equal(api.org.name, 'Acme Eng');
  assert.equal(api.org.role, 'member');
  assert.deepEqual(api.policy, { version: 1, max_assistance_level: 3, forbidden_modes: ['production'] });

  // Insights: a skill appears only once at least 3 opted-in people contribute to it.
  await req('/api/v1/sync', { method: 'POST', json: evidenceFor(1, 'security'), token: t1 });
  await req('/api/v1/sync', { method: 'POST', json: evidenceFor(2, 'security'), token: t2 });
  await req('/api/v1/sync', { method: 'POST', json: evidenceFor(0, 'kubernetes'), token: tOwner });
  let page = visible((await req('/org', { cookie: owner.cookie })).text);
  assert.match(page, /Team insights/);
  assert.match(page, /4 of 4 member\(s\) share/);
  assert.match(page, /Not enough shared data yet \(2 skill\(s\) have fewer than 3 contributors\)/);
  assert.doesNotMatch(page, /<td[^>]*>Application Security<\/td>/);
  await req('/api/v1/sync', { method: 'POST', json: evidenceFor(3, 'security'), token: t3 });
  page = visible((await req('/org', { cookie: owner.cookie })).text);
  assert.match(page, /<td[^>]*>Application Security<\/td><td[^>]*>3<\/td>/);
  assert.doesNotMatch(page, /<td[^>]*>Kubernetes[^<]*<\/td>/, 'one contributor stays hidden');

  // Opting out drops a member below the threshold again.
  assert.match((await post(m3.cookie, '/org/share', {})).location, /share_saved=1/);
  page = visible((await req('/org', { cookie: owner.cookie })).text);
  assert.match(page, /3 of 4 member\(s\) share/);
  assert.doesNotMatch(page, /<td[^>]*>Application Security<\/td>/);

  // Removing / leaving / deleting.
  assert.match((await post(owner.cookie, '/org/leave')).location, /error=owner_leave/);
  assert.doesNotMatch(page.slice(page.lastIndexOf('Org owner'), page.lastIndexOf('Org owner') + 300), /Remove/, 'the owner cannot be removed');
  const m1Id = /name="userId" value="([0-9a-f-]{36})"/.exec(page)[1]; // members sorted by name: Org m1 first
  assert.match((await post(m2.cookie, '/org/remove', { userId: m1Id })).location, /error=not_admin/);
  assert.match((await post(owner.cookie, '/org/remove', { userId: m1Id })).location, /removed=1/);
  assert.equal((await req('/api/v1/org', { token: t1 })).json().org, null, 'm1 removed');
  assert.equal((await req('/api/v1/org', { token: t3 })).json().org?.name, 'Acme Eng', 'only m1 was removed');
  assert.match((await post(m2.cookie, '/org/leave')).location, /left=1/);
  assert.deepEqual((await req('/api/v1/org', { token: t2 })).json(), { org: null, policy: null, policyUpdatedAt: null });
  assert.match((await post(owner.cookie, '/org/delete', { confirm: 'wrong' })).location, /error=confirm/);
  assert.match((await post(owner.cookie, '/org/delete', { confirm: 'Acme Eng' })).location, /deleted=1/);
  assert.equal((await req('/api/v1/org', { token: t3 })).json().org, null);
  assert.equal((await req('/api/v1/org', { token: tOwner })).json().org, null);
});
