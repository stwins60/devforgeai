import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const { createFake } = require('./fake-vscode.cjs');

const root = mkdtempSync(join(tmpdir(), 'devforge-vsc-'));
const home = mkdtempSync(join(tmpdir(), 'devforge-vsc-home-'));
const files = {
  'src/auth.ts': 'export function login(user: string, password: string) {\n  // auth login\n  return password.length > 8;\n}\n',
  '.env': 'DB_PASSWORD=hunter2hunter2\n',
  'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node -e "console.log(7)"' } }),
  '.devforge/config.yaml': 'version: 1\nai:\n  provider: mock\nassistance:\n  default_mode: learning\n',
};
for (const [p, c] of Object.entries(files)) {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), c);
}
for (const a of [['init', '-q'], ['config', 'user.email', 't@e.com'], ['config', 'user.name', 'T'], ['add', '-A'], ['commit', '-qm', 'i']]) spawnSync('git', a, { cwd: root });
process.env.DEVFORGE_HOME = home;
delete process.env.ANTHROPIC_API_KEY;

const fake = createFake({ root });
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  return req === 'vscode' ? fake.vscode : origLoad.call(this, req, ...rest);
};
const ext = require(join(here, '..', 'dist', 'extension.js'));
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
const { state } = fake;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const send = async (m) => { await state.webviewHandler(m); };
const since = (n) => state.messages.slice(n);

before(() => {
  ext.activate(fake.context);
  fake.resolveView();
});

test('every contributed command is registered, and nothing undeclared', () => {
  const declared = pkg.contributes.commands.map((c) => c.command).sort();
  assert.deepEqual([...state.commands.keys()].sort(), declared);
});

test('webview HTML has a strict nonce-based CSP and no inline handlers', () => {
  const html = fake.resolveView().webview.html;
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'nonce-[A-Za-z0-9+/=]+'/);
  assert.ok(!/unsafe-inline|unsafe-eval|onclick=/.test(html));
});

test('ready → state with the project mode from shared config', async () => {
  const n = state.messages.length;
  await send({ type: 'ready' });
  const st = since(n).find((m) => m.type === 'state');
  assert.equal(st.mode, 'learning');
  assert.equal(st.provider, 'mock');
  assert.equal(st.modes.length, 9);
});

test('sidebar ask in learning mode: L2 policy, context shown, code withheld, done', async () => {
  const n = state.messages.length;
  await send({ type: 'ask', text: 'How does auth login work here?' });
  const msgs = since(n);
  const types = msgs.map((m) => m.type);
  for (const t of ['busy', 'start', 'policy', 'context', 'text', 'done']) assert.ok(types.includes(t), t);
  assert.equal(msgs.find((m) => m.type === 'policy').level, 2);
  const ctx = msgs.find((m) => m.type === 'context');
  assert.ok(ctx.files.some((f) => f.path === 'src/auth.ts'));
  assert.ok(!ctx.files.some((f) => f.path === '.env'));
  const text = msgs.filter((m) => m.type === 'text').map((m) => m.text).join('');
  assert.ok(!text.includes('complete implementation'), 'code above the level must not reach the webview');
  assert.ok(msgs.find((m) => m.type === 'done').withheld > 0);
});

test('hint continues the conversation one level higher', async () => {
  const n = state.messages.length;
  await send({ type: 'hint' });
  assert.equal(since(n).find((m) => m.type === 'policy').level, 3);
});

test('Explain Selected Code sends the selected lines of the active file', async () => {
  state.activeTextEditor = fake.editorFor(join(root, 'src/auth.ts'), 0, 2);
  const n = state.messages.length;
  await state.commands.get('devforge.explainSelection')();
  const msgs = since(n);
  assert.ok(state.executed.some((e) => e.id === 'devforge.mentor.focus'));
  assert.match(msgs.find((m) => m.type === 'start').title, /auth\.ts:1-2/);
  assert.deepEqual(msgs.find((m) => m.type === 'context').files.map((f) => f.path), ['src/auth.ts']);
});

test('explaining a sensitive file is refused with an error in the sidebar', async () => {
  state.activeTextEditor = fake.editorFor(join(root, '.env'), 0, 1);
  const n = state.messages.length;
  await state.commands.get('devforge.explainSelection')();
  const err = since(n).find((m) => m.type === 'error');
  assert.match(err.message, /sensitive/);
  assert.ok(!since(n).some((m) => m.type === 'text'));
});

test('Explain This Error passes editor diagnostics as untrusted tool output', async () => {
  state.activeTextEditor = fake.editorFor(join(root, 'src/auth.ts'), 2, 2);
  state.diagnostics = [{ severity: 0, message: "Type 'number' is not assignable to type 'boolean'.", source: 'ts', range: { start: { line: 2 }, end: { line: 2 } } }];
  const n = state.messages.length;
  await state.commands.get('devforge.explainError')();
  assert.match(since(n).find((m) => m.type === 'start').title, /error at .*auth\.ts:3/);
});

test('mode switch via quick pick is shared with the CLI store', async () => {
  state.quickPickQueue.push('production');
  await state.commands.get('devforge.setMode')();
  const st = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'));
  assert.ok(Object.values(st.modeByProject).includes('production'));
  const n = state.messages.length;
  await send({ type: 'ask', text: 'implement auth login' });
  assert.equal(since(n).find((m) => m.type === 'policy').level, 6);
});

test('Preview & apply opens a diff and applies only after explicit approval', async () => {
  state.activeTextEditor = fake.editorFor(join(root, 'src/auth.ts'), 1, 2);
  state.infoAnswer = undefined; // dismissed
  await send({ type: 'applyCode', code: '  // new code\n', lang: 'ts' });
  assert.ok(state.executed.some((e) => e.id === 'vscode.diff'));
  assert.equal(state.edits.length, 0, 'nothing applied without approval');
  state.infoAnswer = 'Apply';
  await send({ type: 'applyCode', code: '  // new code\n', lang: 'ts' });
  assert.equal(state.edits.length, 1);
  assert.equal(state.edits[0].text, '  // new code\n');
  state.infoAnswer = undefined;
});

test('Run Validation Command requires approval through a modal (not allow-listed here)', async () => {
  state.warningAnswer = undefined;
  await state.commands.get('devforge.runTests')();
  assert.ok(state.errors.some((e) => /user_declined/.test(e)));
  state.warningAnswer = 'Run';
  await state.commands.get('devforge.runTests')();
  assert.ok(state.output.some((l) => l.includes('7')));
  assert.ok(state.infos.some((m) => /validation passed/.test(m)));
  state.warningAnswer = undefined;
});

test('Test My Understanding asks questions, shows results and records evidence', async () => {
  state.inputQueue.push('The alternative is a token bucket; the trade-off is burst handling versus simplicity for this login path.', undefined);
  const n = state.messages.length;
  await state.commands.get('devforge.verify')();
  const res = since(n).find((m) => m.type === 'verifyResult');
  assert.equal(res.results.length, 2);
  assert.ok(res.results[0].score > 0);
  assert.equal(res.results[1].score, null, 'skipped answer is not a failure');
  const projects = join(home, 'projects');
  const evidence = readdirSync(projects)
    .map((id) => join(projects, id, 'evidence.jsonl'))
    .filter((f) => existsSync(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('');
  assert.match(evidence, /"source":"verification"/);
});

test('API key from secure storage is used when the env var is absent', async () => {
  writeFileSync(join(root, '.devforge/config.yaml'), 'version: 1\nai:\n  provider: anthropic\nassistance:\n  default_mode: learning\n');
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9'; // unreachable: never touch the real API in tests
  try {
    let n = state.messages.length;
    await send({ type: 'newChat' });
    await send({ type: 'ask', text: 'auth' });
    assert.match(since(n).find((m) => m.type === 'error').message, /ANTHROPIC_API_KEY is not set/);
    state.quickPickQueue.push('ANTHROPIC_API_KEY');
    state.inputQueue.push('sk-test-not-real');
    await state.commands.get('devforge.setApiKey')();
    assert.equal(state.secrets.get('devforge.apiKey.ANTHROPIC_API_KEY'), 'sk-test-not-real');
    n = state.messages.length;
    await send({ type: 'ask', text: 'auth' });
    const err = since(n).find((m) => m.type === 'error');
    assert.ok(err && !/not set/.test(err.message), 'key was found; failure is now the (deliberately unreachable) network');
  } finally {
    delete process.env.ANTHROPIC_BASE_URL;
    writeFileSync(join(root, '.devforge/config.yaml'), files['.devforge/config.yaml']);
  }
});

test('malformed webview messages are ignored', async () => {
  const n = state.messages.length;
  await send({ type: 'rm -rf' });
  await send(null);
  await send('ask');
  assert.equal(state.messages.length, n);
});

test('media referenced by the webview exists', () => {
  for (const f of ['main.js', 'main.css', 'devforge.svg']) assert.ok(existsSync(join(here, '..', 'media', f)), f);
});

test('Choose Provider and Model saves to the user config and warns when the project config overrides it', async () => {
  delete process.env.GROQ_API_KEY;
  const w = state.warnings.length;
  state.quickPickQueue.push('groq');
  state.inputQueue.push('llama-3.3-70b-versatile'); // no key → model list unavailable → typed in
  await state.commands.get('devforge.selectProvider')();
  const saved = readFileSync(join(home, 'config.yaml'), 'utf8');
  assert.match(saved, /provider: groq/);
  assert.match(saved, /model: llama-3\.3-70b-versatile/);
  const warnings = state.warnings.slice(w).join('\n');
  assert.match(warnings, /GROQ_API_KEY is not set/);
  assert.match(warnings, /project config .* overrides it here: this folder still uses mock/);
  assert.ok(!existsSync(join(root, '.devforge', 'config.yaml')) || !/groq/.test(readFileSync(join(root, '.devforge', 'config.yaml'), 'utf8')), 'repo config untouched');
});

test('inline completions: off by default, then gated by the assistance level', async () => {
  const provider = state.inlineProviders[0];
  assert.ok(provider, 'provider registered');
  const file = join(root, 'src', 'auth.ts');
  const doc = {
    uri: { scheme: 'file', fsPath: file },
    lineCount: 4,
    getText: (range) => (range && range.end.line === 3 ? 'export function login(user: string, password: string) {\n  ' : '\n}'),
  };
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
  const pos = new fake.vscode.Position(1, 2);
  assert.deepEqual(await provider.provideInlineCompletionItems(doc, pos, {}, token), [], 'disabled by default');
  await state.commands.get('devforge.toggleInlineCompletions')();
  assert.equal(state.config.get('devforge.inlineCompletions.enabled'), true);
  state.quickPickQueue.push('learning');
  await state.commands.get('devforge.setMode')();
  assert.deepEqual(await provider.provideInlineCompletionItems(doc, pos, {}, token), [], 'learning mode: none');
  state.quickPickQueue.push('production');
  await state.commands.get('devforge.setMode')();
  const items = await provider.provideInlineCompletionItems(doc, pos, {}, token);
  assert.equal(items.length, 1);
  assert.match(items[0].insertText, /mock completion/);
  const envDoc = { ...doc, uri: { scheme: 'file', fsPath: join(root, '.env') } };
  assert.deepEqual(await provider.provideInlineCompletionItems(envDoc, pos, {}, token), [], 'sensitive file: none');
  await state.commands.get('devforge.toggleInlineCompletions')();
});
