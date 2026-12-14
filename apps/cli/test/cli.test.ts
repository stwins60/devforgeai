import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.js');

/** Minimal env for a spawned CLI, plus what Windows needs to start processes (SystemRoot, PATHEXT…). */
function cliEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, DEVFORGE_HOME: home, DEVFORGE_CREDENTIAL_STORE: 'file', ...extra };
  for (const k of ['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'SystemDrive']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'devforge-cli-'));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  const g = (...a: string[]) => spawnSync('git', a, { cwd: root });
  g('init', '-q');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 'T');
  g('add', '-A');
  g('commit', '-qm', 'init');
  return root;
}

function cli(root: string, home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: cliEnv(home, { NO_COLOR: '1' }),
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function setup() {
  const root = repo({
    'src/auth.ts': 'export function login(user: string) { return user.length > 0; } // auth login\n',
    'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node -e "console.log(42)"' } }),
    '.env': 'SECRET=1\n',
  });
  const home = mkdtempSync(join(tmpdir(), 'devforge-home-'));
  return { root, home, run: (...a: string[]) => cli(root, home, ...a) };
}

test('version and help exit 0', () => {
  const { run } = setup();
  assert.equal(run('--version').code, 0);
  assert.equal(run('--help').code, 0);
  assert.match(run('--json', 'version').stdout, /"promptVersion"/);
});

test('unknown command exits 2 (usage)', () => {
  const { run } = setup();
  assert.equal(run('frobnicate').code, 2);
});

test('init creates config, ignore file and instructions; re-run is idempotent', () => {
  const { root, run } = setup();
  const r = run('--json', 'init', '--provider', 'mock', '--mode', 'learning');
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout) as { created: string[] };
  assert.equal(out.created.length, 3);
  const cfg = readFileSync(join(root, '.devforge/config.yaml'), 'utf8');
  assert.match(cfg, /provider: mock/);
  assert.match(cfg, /default_mode: learning/);
  assert.match(cfg, /- npm test/, 'detected validation command is pre-approved');
  assert.ok(existsSync(join(root, '.devforgeignore')));
  assert.equal(JSON.parse(run('--json', 'init').stdout).created.length, 0);
});

test('ask --json: machine-readable result on stdout, policy applied, nothing on stdout but JSON', () => {
  const { run } = setup();
  run('init', '--provider', 'mock', '--mode', 'learning');
  const r = run('--json', 'ask', 'how does auth login work?');
  assert.equal(r.code, 0, r.stderr);
  const j = JSON.parse(r.stdout) as { level: number; guard: { withheldBlocks: number }; context: { included: { path: string }[] }; sessionId: string };
  assert.equal(j.level, 2);
  assert.ok(j.guard.withheldBlocks > 0);
  assert.ok(j.context.included.some((f) => f.path === 'src/auth.ts'));
  assert.ok(!j.context.included.some((f) => f.path === '.env'));
  assert.match(j.sessionId, /^ses_/);
});

test('mode + hint + history + session show/delete', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  assert.equal(run('mode', 'learning').code, 0);
  assert.equal(JSON.parse(run('--json', 'mode').stdout).mode, 'learning');
  run('ask', 'auth login');
  const h = JSON.parse(run('--json', 'hint').stdout) as { level: number; sessionId: string };
  assert.equal(h.level, 3);
  const hist = JSON.parse(run('--json', 'history').stdout) as { id: string }[];
  assert.equal(hist[0]!.id, h.sessionId);
  assert.equal(JSON.parse(run('--json', 'session', 'show', h.sessionId).stdout).messages.length, 4);
  assert.equal(run('session', 'delete', h.sessionId).code, 0);
  assert.equal(run('session', 'show', h.sessionId).code, 1);
});

test('invalid assistance level is a usage error', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  assert.equal(run('ask', 'x', '--assistance', '9').code, 2);
});

test('missing provider key: exit 4 with a machine-readable error on stderr', () => {
  const { run } = setup();
  run('init');
  const r = run('--json', 'ask', 'hello');
  assert.equal(r.code, 4);
  assert.equal(r.stdout, '');
  assert.equal(JSON.parse(r.stderr).error.code, 'provider_unavailable');
});

test('test command: allow-listed runs; others denied non-interactively with exit 5; production blocked with 6', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  const ok = run('--json', 'test');
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(JSON.parse(ok.stdout).stdout, /42/);
  assert.equal(run('--non-interactive', 'test', 'node', '-e', '1').code, 5);
  assert.equal(run('--non-interactive', 'test', 'terraform', 'apply').code, 6);
  const failing = run('--non-interactive', 'test', 'npm', 'test', '--', '--bogus');
  assert.ok(failing.code === 0 || failing.code === 1);
});

test('explain refuses sensitive files and paths outside the workspace', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  assert.equal(run('explain', '.env').code, 5);
  // A real file outside the workspace (not /etc/hostname: macOS has none, which gives not_found).
  const outside = join(mkdtempSync(join(tmpdir(), 'devforge-outside-')), 'notes.txt');
  writeFileSync(outside, 'outside');
  assert.equal(run('explain', outside).code, 5);
  assert.equal(run('explain', 'src/auth.ts').code, 0);
});

test('verify with --answers-file records evidence; skills reports it with uncertainty', () => {
  const { root, run } = setup();
  run('init', '--provider', 'mock');
  run('ask', 'auth login design');
  const answers = join(root, 'answers.json');
  writeFileSync(answers, JSON.stringify(['The alternative is session cookies; the trade-off is revocation versus statelessness for this service.', '']));
  const v = run('--json', 'verify', '--answers-file', answers);
  assert.equal(v.code, 0, v.stderr);
  const vj = JSON.parse(v.stdout) as { results: { score: number | null }[] };
  assert.equal(vj.results.length, 2);
  assert.equal(vj.results[1]!.score, null);
  const s = JSON.parse(run('--json', 'skills').stdout) as { profiles: { qualifyingEvidence: number; insufficientEvidence: boolean }[] };
  const assessed = s.profiles.filter((p) => p.qualifyingEvidence > 0);
  assert.equal(assessed.length, 1);
  assert.equal(assessed[0]!.insufficientEvidence, true);
});

test('review with no changes reports nothing to review', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  spawnSync('git', ['add', '-A'], { cwd: setup().root });
  const r = run('--json', 'review', '--staged');
  assert.equal(r.code, 0, r.stderr);
});

test('context preview sends nothing and lists sensitive exclusions', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  const j = JSON.parse(run('--json', 'context', 'auth env').stdout) as { included: { path: string }[]; excluded: { path: string; reason: string }[] };
  assert.ok(j.included.some((f) => f.path === 'src/auth.ts'));
  assert.deepEqual(j.excluded.find((x) => x.path === '.env'), { path: '.env', reason: 'sensitive' });
});

test('chat refuses to run without a terminal', () => {
  const { run } = setup();
  assert.equal(run('chat').code, 2);
});

test('independent mode: ask is refused with exit 6 and no model call', () => {
  const { run } = setup();
  run('init', '--provider', 'mock');
  const r = run('--json', '--mode', 'independent', 'ask', 'implement auth');
  assert.equal(r.code, 6);
  assert.equal(JSON.parse(r.stdout).modelCalled, false);
});

test('provider set/list: hosted presets need a model, --model reaches the subcommand, project config overrides are reported', () => {
  const { root, home, run } = setup();
  assert.equal(run('provider', 'set', 'groq').code, 2);
  const set = run('--json', 'provider', 'set', 'gemini', '--model', 'gemini-2.5-pro');
  assert.equal(set.code, 0, set.stderr);
  assert.deepEqual(JSON.parse(set.stdout).ai, { provider: 'gemini', model: 'gemini-2.5-pro' });
  assert.match(readFileSync(join(home, 'config.yaml'), 'utf8'), /provider: gemini/);
  const show = JSON.parse(run('--json', 'provider', 'show').stdout);
  assert.equal(show.provider, 'gemini');
  assert.equal(show.apiKeyEnv, 'GEMINI_API_KEY');
  const list = JSON.parse(run('--json', 'provider', 'list').stdout) as { id: string }[];
  assert.deepEqual(list.map((p) => p.id), ['anthropic', 'openai', 'azure', 'groq', 'gemini', 'openai-compatible', 'mock']);
  // A repo that pins a provider wins over the user config; say so instead of silently ignoring the choice.
  run('init', '--provider', 'mock');
  const over = JSON.parse(run('--json', 'provider', 'set', 'groq', '--model', 'llama-3.3-70b-versatile').stdout);
  assert.match(over.overriddenHere, /project config/);
  const mixed = run('provider', 'set', 'openai', '--model', 'claude-opus-5-5');
  assert.equal(mixed.code, 0, 'a mismatch warns but does not block (custom gateways exist)');
  assert.match(mixed.stderr, /"claude-opus-5-5" looks like a model from Anthropic, not OpenAI/);
  void root;
});

test('sync points at next steps when there is nothing to upload or apply', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  let settings: unknown = null;
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/settings') return res.end(JSON.stringify({ settings }));
    if (req.url === '/api/v1/sync') return req.resume().on('end', () => res.end('{"ok":true}'));
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), 'devforge-home-'));
  writeFileSync(join(home, 'credentials.json'), JSON.stringify({ url, token: 'dfp_test', email: 't@example.com' }), { mode: 0o600 });
  const root = repo({ 'a.txt': 'a\n' });
  const sync = (...extra: string[]) =>
    new Promise<{ code: number | null; err: string }>((resolve) => {
      const p = spawn(process.execPath, [BIN, 'sync', ...extra], { cwd: root, env: cliEnv(home, { NO_COLOR: '1' }) });
      let err = '';
      p.stderr.on('data', (b) => (err += b));
      p.on('close', (code) => resolve({ code, err }));
    });
  try {
    const empty = await sync();
    assert.equal(empty.code, 0, empty.err);
    assert.match(empty.err, /Synced 0 projects/);
    assert.match(empty.err, /No projects on this machine yet\. In a repo, run `devforge init`/);
    assert.ok(empty.err.includes(`No model saved on the web yet. Choose one at ${url}/settings`), empty.err);

    assert.match((await sync('--no-settings')).err, /^(?![\s\S]*No model saved)/, '--no-settings: no settings hint');

    settings = { provider: 'openai', model: 'claude-opus-5-5', baseUrl: null, updatedAt: new Date().toISOString() };
    const mixed = await sync();
    assert.match(mixed.err, /Ignored model settings from the platform: "claude-opus-5-5" is from Anthropic, but the provider is openai\. Fix it at http:\/\/127\.0\.0\.1:\d+\/settings/);
    assert.equal(existsSync(join(home, 'config.yaml')), false, 'mismatched settings are not written');

    settings = { provider: 'groq', model: 'llama-3.3-70b-versatile', baseUrl: null, updatedAt: new Date().toISOString() };
    const applied = await sync();
    assert.match(applied.err, /Applied model settings: groq\/llama-3\.3-70b-versatile/);
    assert.doesNotMatch(applied.err, /No model saved/);
  } finally {
    server.close();
  }
});

test('data export and purge (purge needs --confirm when non-interactive)', () => {
  const { run, root, home } = setup();
  assert.equal(run('--provider', 'mock', 'ask', 'how does git rebase work').code, 0);
  const exp = JSON.parse(run('data', 'export').stdout) as { projects: { sessions: unknown[] }[] };
  assert.equal(exp.projects[0]!.sessions.length, 1);
  const out = join(root, 'export.json');
  assert.equal(run('--json', 'data', 'export', '--out', out).code, 0);
  assert.ok(existsSync(out));
  assert.equal(run('data', 'export', '--out', out).code !== 0, true, 'never overwrites an existing file');
  const refused = run('--non-interactive', 'data', 'purge', '--project');
  assert.equal(refused.code, 5);
  assert.equal(run('--json', 'data', 'purge', '--project', '--confirm').code, 0);
  assert.equal((JSON.parse(run('--json', 'history').stdout) as unknown[]).length, 0);
  assert.equal(run('data', 'purge', '--all', '--project', '--confirm').code, 2);
  assert.equal(run('--json', 'data', 'purge', '--all', '--confirm').code, 0);
  assert.ok(!existsSync(join(home, 'projects')));
});

test('refresh: lists due skills, nudges once, records refresh evidence, snoozes and switches off', async () => {
  const { createHash } = await import('node:crypto');
  const { realpathSync } = await import('node:fs');
  const { run, root, home } = setup();
  // The CLI's root comes from git (long names on Windows); realpathSync.native matches it, plain realpathSync keeps 8.3 short names.
  const pid = createHash('sha256').update(realpathSync.native(root)).digest('hex').slice(0, 16);
  mkdirSync(join(home, 'projects', pid), { recursive: true });
  const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const ev = (id: string) => JSON.stringify({ id, projectId: pid, skill: 'git', source: 'verification', score: 0.7, confidence: 0.6, evaluator: 'deterministic', timestamp: old });
  writeFileSync(join(home, 'projects', pid, 'evidence.jsonl'), `${ev('ev_a')}\n${ev('ev_b')}\n`);

  const list = JSON.parse(run('--json', 'refresh').stdout) as { due: { skill: string }[] };
  assert.deepEqual(list.due.map((d) => d.skill), ['git']);

  const ask1 = run('--provider', 'mock', '-m', 'learning', 'ask', 'how do I use git rebase');
  assert.match(ask1.stderr, /refresh due: Git/);
  const ask2 = run('--provider', 'mock', '-m', 'learning', 'ask', 'and cherry-pick?');
  assert.doesNotMatch(ask2.stderr, /refresh due/, 'at most once a day');

  const answers = join(root, 'answers.json');
  writeFileSync(answers, JSON.stringify(['Rebase rewrites commits onto a new base; it keeps history linear but changes hashes, so avoid it on shared branches.', 'x']));
  const r = run('--provider', 'mock', '--json', 'refresh', 'git', '--answers-file', answers);
  assert.equal(r.code, 0, r.stderr);
  const evidence = readFileSync(join(home, 'projects', pid, 'evidence.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { skill: string; details?: { refreshOf?: string } });
  assert.ok(evidence.filter((e) => e.details?.refreshOf === 'git').every((e) => e.skill === 'git'));
  assert.equal(evidence.filter((e) => e.details?.refreshOf === 'git').length, 2);
  assert.equal((JSON.parse(run('--json', 'refresh').stdout) as { due: unknown[] }).due.length, 0, 'fresh evidence clears the due date');

  assert.equal(run('refresh', 'nope', '--snooze', '3').code !== 0, true);
  assert.equal(JSON.parse(run('--json', 'refresh', 'git', '--snooze', '3').stdout).snoozed[0], 'git');
  assert.equal(JSON.parse(run('--json', 'refresh', '--off').stdout).prompts, 'off');
});

test('assess and simulate: list, start, no AI help while active, submit records evidence, abandon', () => {
  const { run } = setup();
  const listed = JSON.parse(run('--json', 'assess').stdout) as { tasks: { id: string; kind: string }[] };
  assert.ok(listed.tasks.some((t) => t.id === 'js-rate-limiter'));
  const sims = JSON.parse(run('--json', 'simulate').stdout) as { tasks: { kind: string }[] };
  assert.ok(sims.tasks.length >= 2 && sims.tasks.every((t) => t.kind === 'debugging'));

  const started = JSON.parse(run('--json', 'simulate', 'debug-cart-total').stdout) as { started: { dir: string } };
  assert.ok(existsSync(join(started.started.dir, 'TASK.md')));
  const blocked = run('--provider', 'mock', '-m', 'production', 'ask', 'fix the cart total bug');
  assert.equal(blocked.code, 6, 'assessment mode blocks solution help');
  assert.equal(run('assess', 'javascript').code !== 0, true, 'one task at a time');

  writeFileSync(join(started.started.dir, 'cart.mjs'), 'export function total(items, d = 0) { let p = 0; for (const i of items) p += Math.round(i.price * 100) * i.qty; return Math.round(p * (1 - d / 100)) / 100; }\n');
  const sub = run('--json', 'assess', '--submit');
  assert.equal(sub.code, 0, sub.stderr);
  const res = JSON.parse(sub.stdout) as { score: number; skill: string };
  assert.equal(res.score, 1);
  assert.equal(res.skill, 'debugging');
  const skills = JSON.parse(run('--json', 'skills').stdout) as { profiles: { skill: string; qualifyingEvidence: number }[] };
  assert.equal(skills.profiles.find((p) => p.skill === 'debugging')!.qualifyingEvidence, 1);
  assert.equal(run('--provider', 'mock', 'ask', 'fix it').code, 0, 'help is back after submitting');

  assert.equal(run('--json', 'assess', 'security').code, 0);
  assert.equal(JSON.parse(run('--json', 'assess', '--abandon').stdout).abandoned, 'sec-escape-html');
  assert.notEqual(run('assess', '--submit').code, 0, 'nothing in progress');
});

test('agent proposes; apply needs approval (or user-level allow); undo restores', () => {
  const { run, root, home } = setup();
  const r = run('--provider', 'mock', '-m', 'production', '--json', 'agent', 'make login faster');
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout) as { toolCalls: number; patches: string[]; apply: { applied: boolean; reason: string }; sessionId: string };
  assert.equal(out.toolCalls, 2);
  assert.deepEqual(out.patches, ['DEVFORGE_AGENT_NOTES.md']);
  assert.deepEqual(out.apply, { applied: false, reason: 'non_interactive_unapproved' });
  assert.ok(!existsSync(join(root, 'DEVFORGE_AGENT_NOTES.md')));
  assert.equal(run('apply').code, 5, 'non-interactive apply is denied');

  writeFileSync(join(home, 'config.yaml'), 'version: 1\npermissions:\n  file_write: allow\n');
  const applied = run('--json', 'apply', '--session', out.sessionId);
  assert.equal(applied.code, 0, applied.stderr);
  assert.equal(JSON.parse(applied.stdout).applied, true);
  assert.ok(existsSync(join(root, 'DEVFORGE_AGENT_NOTES.md')));
  assert.equal((JSON.parse(run('--json', 'undo', '--list').stdout) as unknown[]).length, 1);
  assert.equal(run('undo').code, 0);
  assert.ok(!existsSync(join(root, 'DEVFORGE_AGENT_NOTES.md')));
  assert.notEqual(run('undo').code, 0, 'nothing left to undo');
});

test('mcp: initialize, list tools, policy-guarded ask, sensitive files refused, unknown method', () => {
  const { root, home } = setup();
  const msgs = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'devforge_ask', arguments: { question: 'how does auth login work?' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'devforge_explain', arguments: { path: '.env' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'devforge_policy', arguments: {} } },
    { jsonrpc: '2.0', id: 6, method: 'resources/list' },
  ];
  const r = spawnSync(process.execPath, [BIN, '--provider', 'mock', '-m', 'learning', 'mcp'], {
    cwd: root,
    encoding: 'utf8',
    input: msgs.map((m) => JSON.stringify(m)).join('\n') + '\nnot json\n',
    env: cliEnv(home, { NO_COLOR: '1' }),
  });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim().split('\n').map((l) => JSON.parse(l) as { id: number | null; result?: Record<string, unknown>; error?: { code: number } });
  const byId = (id: number) => out.find((m) => m.id === id)!;
  assert.equal((byId(1).result!.serverInfo as { name: string }).name, 'devforge');
  const names = (byId(2).result!.tools as { name: string }[]).map((t) => t.name);
  assert.deepEqual(names.sort(), ['devforge_ask', 'devforge_competency', 'devforge_context', 'devforge_explain', 'devforge_policy', 'devforge_review']);
  const ask = (byId(3).result!.content as { text: string }[])[0]!.text;
  assert.match(ask, /mode learning · level 2/);
  assert.ok(!ask.includes('complete implementation'), 'output guard applies over MCP');
  assert.equal(byId(4).result!.isError, true);
  assert.match((byId(4).result!.content as { text: string }[])[0]!.text, /sensitive/);
  assert.match((byId(5).result!.content as { text: string }[])[0]!.text, /"mode": "learning"/);
  assert.equal(byId(6).error!.code, -32601);
  assert.equal(out.find((m) => m.id === null)!.error!.code, -32700);
  assert.equal(out.length, 7, 'no reply to notifications');
});

test('review --ci: SARIF/JSON/Markdown, findings outside the diff dropped, --fail-on sets the exit code', () => {
  const { run, root } = setup();
  writeFileSync(join(root, 'src', 'auth.ts'), 'export function login(user: string) { return eval(user); }\n');
  const json = run('--provider', 'mock', 'review', '--ci', '--format', 'json', '--fail-on', 'high');
  assert.equal(json.code, 0, json.stderr);
  const j = JSON.parse(json.stdout) as { findings: { file: string; severity: string }[]; droppedOutsideDiff: number };
  assert.deepEqual(j.findings.map((f) => [f.file, f.severity]), [['src/auth.ts', 'medium']]);
  assert.equal(j.droppedOutsideDiff, 1);
  const sarif = run('--provider', 'mock', 'review', '--ci', '--format', 'sarif', '--fail-on', 'medium');
  assert.equal(sarif.code, 1, 'medium finding fails at --fail-on medium');
  const s = JSON.parse(sarif.stdout) as { version: string; runs: { results: { level: string; locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }[] }[] };
  assert.equal(s.version, '2.1.0');
  assert.equal(s.runs[0]!.results[0]!.level, 'warning');
  assert.equal(s.runs[0]!.results[0]!.locations[0]!.physicalLocation.artifactLocation.uri, 'src/auth.ts');
  const md = run('--provider', 'mock', 'review', '--ci', '--fail-on', 'none');
  assert.equal(md.code, 0);
  assert.match(md.stdout, /### DevForge AI review/);
  assert.match(md.stdout, /\| 🟡 medium \| `src\/auth.ts:1` \|/);
  assert.equal(run('--provider', 'mock', 'review', '--ci', '--format', 'xml').code, 2);
});

test('adr, incident and postmortem: right modes, numbered files written only when allowed', () => {
  const { run, root, home } = setup();
  const draft = JSON.parse(run('--provider', 'mock', '--json', 'adr', 'Use Postgres for sessions', '--write').stdout) as { mode: string; file: { written: boolean; reason: string } };
  assert.equal(draft.mode, 'architect');
  assert.deepEqual([draft.file.written, draft.file.reason], [false, 'non_interactive_unapproved']);
  writeFileSync(join(home, 'config.yaml'), 'version: 1\npermissions:\n  file_write: allow\n');
  mkdirSync(join(root, 'docs', 'adr'), { recursive: true });
  writeFileSync(join(root, 'docs', 'adr', '0007-old.md'), '# old\n');
  const w = JSON.parse(run('--provider', 'mock', '--json', 'adr', 'Use Postgres for sessions!', '--write').stdout) as { file: { written: boolean; path: string } };
  assert.deepEqual([w.file.written, w.file.path], [true, 'docs/adr/0008-use-postgres-for-sessions.md']);
  assert.ok(existsSync(join(root, w.file.path)));

  const inc = JSON.parse(run('--provider', 'mock', '--json', 'incident', 'API returns 502 since the deploy').stdout) as { mode: string; sessionId: string };
  assert.equal(inc.mode, 'incident');
  const pm = JSON.parse(run('--provider', 'mock', '--json', 'postmortem', '--write').stdout) as { file: { written: boolean; path: string } };
  assert.equal(pm.file.written, true);
  assert.match(pm.file.path, /^docs\/postmortems\/\d{4}-\d{2}-\d{2}-api-returns-502-since-the-deploy\.md$/);
  assert.equal(run('undo').code, 0, 'the written postmortem can be undone');
  assert.ok(!existsSync(join(root, pm.file.path)));
});

test('sync applies the organisation policy (validated, strictest-wins) and removes it after leaving', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  let org: unknown = { org: { name: 'Acme' }, policy: { version: 1, forbidden_modes: ['production'], max_assistance_level: 3 }, policyUpdatedAt: '2026-12-13T10:00:00.000Z' };
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/settings') return res.end(JSON.stringify({ settings: null }));
    if (req.url === '/api/v1/org') return res.end(JSON.stringify(org));
    if (req.url === '/api/v1/sync') return req.resume().on('end', () => res.end('{"ok":true}'));
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const home = mkdtempSync(join(tmpdir(), 'devforge-home-'));
  writeFileSync(join(home, 'credentials.json'), JSON.stringify({ url, token: 'dfp_test', email: 't@example.com', createdAt: '' }), { mode: 0o600 });
  const root = repo({ 'a.txt': 'a\n' });
  const run = (...args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const p = spawn(process.execPath, [BIN, ...args], { cwd: root, env: cliEnv(home, { NO_COLOR: '1' }) });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', (b) => (stdout += b));
      p.stderr.on('data', (b) => (stderr += b));
      p.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  try {
    const dry = JSON.parse((await run('--json', '--dry-run', 'sync')).stdout) as { org: { status: string } };
    assert.equal(dry.org.status, 'would_apply');
    assert.ok(!existsSync(join(home, 'org-policy.synced.yaml')));
    const applied = JSON.parse((await run('--json', 'sync')).stdout) as { org: { status: string; org: string } };
    assert.deepEqual([applied.org.status, applied.org.org], ['applied', 'Acme']);
    assert.match(readFileSync(join(home, 'org-policy.synced.yaml'), 'utf8'), /forbidden_modes:\n  - production/);
    assert.equal(JSON.parse((await run('--json', 'sync')).stdout).org.status, 'unchanged');
    const blocked = await run('--provider', 'mock', '-m', 'production', 'ask', 'hi');
    assert.equal(blocked.code, 6, 'production mode is now forbidden by the org');
    const cfg = JSON.parse((await run('--provider', 'mock', '--json', 'config', 'show')).stdout) as { orgPolicy: { max_assistance_level: number } };
    assert.equal(cfg.orgPolicy.max_assistance_level, 3);

    org = { org: { name: 'Acme' }, policy: { version: 1, max_assistance_level: 'all of them' }, policyUpdatedAt: null };
    const rejected = JSON.parse((await run('--json', 'sync')).stdout) as { org: { status: string } };
    assert.equal(rejected.org.status, 'rejected');
    assert.match(readFileSync(join(home, 'org-policy.synced.yaml'), 'utf8'), /max_assistance_level: 3/, 'previous policy kept');

    org = { org: null, policy: null, policyUpdatedAt: null };
    assert.equal(JSON.parse((await run('--json', 'sync')).stdout).org.status, 'removed');
    assert.ok(!existsSync(join(home, 'org-policy.synced.yaml')));
  } finally {
    server.close();
  }
});

test('review --ci --output: several formats from one run (JUnit, GitLab Code Quality, Markdown); bad specs are usage errors', () => {
  const { run, root } = setup();
  writeFileSync(join(root, 'src', 'auth.ts'), 'export function login(user: string) { return eval(user); }\n');
  const out = join(root, 'reports');
  const r = run('--provider', 'mock', 'review', '--ci', '--format', 'sarif', '--fail-on', 'medium',
    '--output', `junit=${join(out, 'junit.xml')}`, '--output', `codequality=${join(out, 'cq.json')}`, '--output', `markdown:${join(out, 'review.md')}`);
  assert.equal(r.code, 1, 'medium finding fails at --fail-on medium');
  assert.equal((JSON.parse(r.stdout) as { version: string }).version, '2.1.0', 'stdout still has --format');
  const junit = readFileSync(join(out, 'junit.xml'), 'utf8');
  assert.match(junit, /<testsuites name="DevForge AI review" tests="1" failures="1">/);
  assert.match(junit, /<testcase classname="devforge.review.medium" name="\[medium\] src\/auth.ts:1 [^"]*" file="src\/auth.ts"><failure type="medium"/);
  const cq = JSON.parse(readFileSync(join(out, 'cq.json'), 'utf8')) as { severity: string; location: { path: string; lines: { begin: number } }; fingerprint: string }[];
  assert.equal(cq.length, 1);
  assert.equal(cq[0]!.severity, 'major');
  assert.deepEqual(cq[0]!.location, { path: 'src/auth.ts', lines: { begin: 1 } });
  assert.match(cq[0]!.fingerprint, /^[0-9a-f]{64}$/);
  assert.match(readFileSync(join(out, 'review.md'), 'utf8'), /### DevForge AI review/);
  // Below the threshold: recorded, not a failure.
  const pass = run('--provider', 'mock', 'review', '--ci', '--format', 'junit', '--fail-on', 'high');
  assert.equal(pass.code, 0);
  assert.match(pass.stdout, /failures="0"/);
  assert.match(pass.stdout, /<system-out>/);
  assert.equal(run('--provider', 'mock', 'review', '--ci', '--output', 'pdf=x.pdf').code, 2);
  assert.equal(run('--provider', 'mock', 'review', '--ci', '--output', 'junit').code, 2);
  assert.equal(run('--provider', 'mock', 'review', '--ci', '--output', 'junit=a.xml', '--output', 'sarif=a.xml').code, 2);
  assert.equal(run('--provider', 'mock', 'review', '--output', 'junit=a.xml').code, 2, '--output needs --ci');
});

test('profiles: separate config per profile, --profile and DEVFORGE_PROFILE pick one, saved default for new terminals, safe delete', () => {
  const { root, home, run } = setup();
  const withEnv = (env: Record<string, string>, ...args: string[]) => {
    const r = spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env: cliEnv(home, { NO_COLOR: '1', ...env }) });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  assert.equal(run('profile', 'create', 'work').code, 0);
  assert.equal(run('profile', 'create', 'work').code, 2, 'duplicate');
  assert.equal(run('profile', 'create', 'Bad Name').code, 2);
  assert.equal(run('config', 'set', 'assistance.default_mode', 'learning').code, 0);
  assert.equal(run('profile', 'create', 'home', '--from', 'default').code, 0);
  assert.equal(run('--profile', 'work', 'config', 'set', 'assistance.default_mode', 'pair').code, 0);
  assert.equal(run('config', 'get', 'assistance.default_mode').stdout.trim(), 'learning', 'default profile untouched');
  assert.equal(run('--profile', 'home', 'config', 'get', 'assistance.default_mode').stdout.trim(), 'learning', '--from copied settings');
  assert.equal(withEnv({ DEVFORGE_PROFILE: 'work' }, 'config', 'get', 'assistance.default_mode').stdout.trim(), 'pair');
  assert.ok(existsSync(join(home, 'profiles', 'work', 'config.yaml')));
  // Saved default; the env var (this terminal) still wins.
  assert.equal(run('profile', 'use', 'work').code, 0);
  const shown = JSON.parse(run('--json', 'profile', 'show').stdout) as { name: string; source: string };
  assert.deepEqual([shown.name, shown.source], ['work', 'file']);
  assert.equal((JSON.parse(withEnv({ DEVFORGE_PROFILE: 'home' }, '--json', 'profile', 'show').stdout) as { name: string }).name, 'home');
  assert.equal(run('profile', 'env', 'home', '--shell', 'sh').stdout.trim(), 'export DEVFORGE_PROFILE=home');
  assert.equal(run('profile', 'env', 'home', '--shell', 'powershell').stdout.trim(), '$env:DEVFORGE_PROFILE = "home"');
  const list = JSON.parse(run('--json', 'profile', 'list').stdout) as { name: string; active: boolean }[];
  assert.deepEqual(list.map((p) => [p.name, p.active]), [['default', false], ['home', false], ['work', true]]);
  // Sessions are per profile.
  assert.equal(run('--provider', 'mock', 'ask', 'what is auth?').code, 0);
  assert.equal((JSON.parse(run('--json', 'history').stdout) as unknown[]).length, 1);
  assert.equal((JSON.parse(run('--profile', 'default', '--json', 'history').stdout) as unknown[]).length, 0);
  // Unknown profile, deleting the active / default / logged-in profile are refused.
  assert.equal(run('--profile', 'nope', 'history').code, 1);
  assert.equal(run('profile', 'delete', 'work', '--yes').code, 2);
  assert.equal(run('profile', 'delete', 'default', '--yes').code, 2);
  writeFileSync(join(home, 'profiles', 'home', 'credentials.json'), JSON.stringify({ url: 'https://x.example', email: 'h@example.com', token: 't', tokenStore: 'file', createdAt: '' }));
  assert.equal(run('profile', 'delete', 'home', '--yes').code, 2, 'logged in: log out first');
  assert.equal(run('profile', 'delete', 'home').code, 5, 'non-interactive delete needs --yes');
  assert.equal(run('profile', 'use', 'default').code, 0);
  assert.equal(run('profile', 'delete', 'work', '--yes').code, 0);
  assert.ok(!existsSync(join(home, 'profiles', 'work')));
});

test('config get/set/unset/keys: typed values, validated, secrets refused, personal keys stay out of the repo, comments kept', () => {
  const { run, root, home } = setup();
  assert.equal(run('config', 'set', 'permissions.allowed_commands', '[npm test, make lint]').code, 0);
  assert.deepEqual(JSON.parse(run('--json', 'config', 'get', 'permissions.allowed_commands').stdout).value, ['npm test', 'make lint']);
  assert.equal(run('config', 'set', 'context.max_files', '80').code, 0);
  assert.equal(JSON.parse(run('--json', 'config', 'get', 'context.max_files').stdout).value, 80);
  assert.equal(run('config', 'set', 'context.max_files', 'lots').code, 3);
  assert.equal(run('config', 'set', 'assistance.default_level', '9').code, 3);
  assert.equal(run('config', 'set', 'no.such_key', '1').code, 2);
  const secret = run('config', 'set', 'ai.api_key_env', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH');
  assert.equal(secret.code, 3);
  assert.ok(!readFileSync(join(home, 'config.yaml'), 'utf8').includes('sk-ant'));
  assert.equal(run('config', 'unset', 'context.max_files').code, 0);
  assert.equal(JSON.parse(run('--json', 'config', 'unset', 'context.max_files').stdout).removed, false);
  assert.ok(!/^context:/m.test(readFileSync(join(home, 'config.yaml'), 'utf8')), 'empty section removed');
  // Project config: needs init, keeps its comments, refuses personal (data.*) keys.
  assert.equal(run('config', 'set', '--project', 'assistance.default_mode', 'learning').code, 1);
  run('init');
  assert.equal(run('config', 'set', '--project', 'assistance.default_mode', 'learning').code, 0);
  const projectCfg = readFileSync(join(root, '.devforge', 'config.yaml'), 'utf8');
  assert.match(projectCfg, /^# DevForge project configuration/);
  assert.match(projectCfg, /default_mode: learning/);
  assert.equal(run('config', 'set', '--project', 'data.session_retention_days', '5').code, 2);
  const keys = JSON.parse(run('--json', 'config', 'keys').stdout) as { key: string; type: string }[];
  assert.ok(keys.some((k) => k.key === 'assistance.default_mode' && k.type.includes('learning')));
});

test('sync applies web preferences (whitelisted keys, re-validated), leaves unset ones alone', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  let preferences: unknown = { defaultMode: 'learning', defaultLevel: 2, verification: null, sessionRetentionDays: 90, updatedAt: '' };
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/settings') return res.end(JSON.stringify({ settings: null, preferences }));
    if (req.url === '/api/v1/org') return res.end(JSON.stringify({ org: null, policy: null, policyUpdatedAt: null }));
    if (req.url === '/api/v1/sync') return req.resume().on('end', () => res.end('{"ok":true}'));
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const home = mkdtempSync(join(tmpdir(), 'devforge-home-'));
  writeFileSync(join(home, 'credentials.json'), JSON.stringify({ url, token: 'dfp_test', email: 't@example.com', createdAt: '' }), { mode: 0o600 });
  writeFileSync(join(home, 'config.yaml'), 'version: 1\nlearning:\n  verification: off # mine\n');
  const root = repo({ 'a.txt': 'a\n' });
  const run = (...args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const p = spawn(process.execPath, [BIN, ...args], { cwd: root, env: cliEnv(home, { NO_COLOR: '1' }) });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', (b) => (stdout += b));
      p.stderr.on('data', (b) => (stderr += b));
      p.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  try {
    const dry = await run('--dry-run', '--json', 'sync');
    assert.equal(dry.code, 0, dry.stderr);
    assert.equal((JSON.parse(dry.stdout) as { preferences: { status: string } }).preferences.status, 'would_apply');
    assert.doesNotMatch(readFileSync(join(home, 'config.yaml'), 'utf8'), /default_mode/, 'dry run writes nothing');
    const first = await run('--json', 'sync');
    assert.equal(first.code, 0, first.stderr);
    const p = (JSON.parse(first.stdout) as { preferences: { status: string; changed: string[] } }).preferences;
    assert.equal(p.status, 'applied');
    assert.deepEqual(p.changed, ['assistance.default_mode=learning', 'assistance.default_level=2', 'data.session_retention_days=90']);
    const cfg = readFileSync(join(home, 'config.yaml'), 'utf8');
    assert.match(cfg, /verification: off # mine/, 'unset web value leaves the local one (and its comment)');
    assert.match(cfg, /default_mode: learning/);
    assert.equal((JSON.parse((await run('--json', 'sync')).stdout) as { preferences: { status: string } }).preferences.status, 'unchanged');
    preferences = { defaultMode: 'assessment', defaultLevel: null, verification: null, sessionRetentionDays: null };
    const bad = JSON.parse((await run('--json', 'sync')).stdout) as { preferences: { status: string } };
    assert.equal(bad.preferences.status, 'rejected');
  } finally {
    server.close();
  }
});
