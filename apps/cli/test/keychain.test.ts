import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _macos, _secretService, _windowsDpapi, detectKeychain, type Keychain, type Runner } from '../src/keychain.js';
import { readCredentials, setKeychainForTests, writeCredentials, deleteCredentials } from '../src/credentials.js';

function recorder(reply: (file: string, args: string[], input?: string) => { status: number; stdout?: string; stderr?: string }) {
  const calls: { file: string; args: string[]; input?: string }[] = [];
  const run: Runner = (file, args, input) => {
    calls.push({ file, args, input });
    const r = reply(file, args, input);
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  };
  return { calls, run };
}

test('backends never put the token on the command line', () => {
  const TOKEN = 'dfp_abcdefghijklmnop';
  const mac = recorder(() => ({ status: 0 }));
  _macos(mac.run).set('https://devforge.example', TOKEN);
  assert.equal(mac.calls[0]!.file, '/usr/bin/security');
  assert.deepEqual(mac.calls[0]!.args, ['-i']);
  assert.ok(mac.calls[0]!.input!.includes(TOKEN));
  const lin = recorder(() => ({ status: 0 }));
  _secretService(lin.run, '/usr/bin/secret-tool').set('https://devforge.example', TOKEN);
  assert.equal(lin.calls[0]!.input, TOKEN);
  const win = recorder(() => ({ status: 0, stdout: 'QUJDREVGR0hJSktMTU5PUA==\n' }));
  const blob = _windowsDpapi(win.run, { SystemRoot: 'C:\\Windows' }).set('u', TOKEN);
  assert.equal(blob, 'QUJDREVGR0hJSktMTU5PUA==');
  assert.match(win.calls[0]!.file, /WindowsPowerShell.v1\.0.powershell\.exe$/);
  for (const c of [...mac.calls, ...lin.calls, ...win.calls]) assert.ok(!c.args.some((a) => a.includes(TOKEN)), `${c.file} argv`);
  assert.throws(() => _macos(mac.run).set('u', 'bad"token with spaces'));
});

test('detection: Linux needs secret-tool and a D-Bus session', () => {
  assert.equal(detectKeychain('linux', { PATH: '/nonexistent' }), undefined);
  assert.equal(detectKeychain('freebsd', {}), undefined);
  assert.equal(detectKeychain('win32', { SystemRoot: 'C:\\Windows' })?.kind, 'windows-dpapi');
});

function fakeKeychain(): Keychain & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return { kind: 'secret-service', items, set: (a, s) => (items.set(a, s), ''), get: (a) => items.get(a) ?? null, delete: (a) => void items.delete(a) };
}

test('credentials: token goes to the keychain when available, else the 0600 file', () => {
  const home = mkdtempSync(join(tmpdir(), 'devforge-cred-'));
  const prev = { h: process.env.DEVFORGE_HOME, s: process.env.DEVFORGE_CREDENTIAL_STORE };
  process.env.DEVFORGE_HOME = home;
  delete process.env.DEVFORGE_CREDENTIAL_STORE;
  try {
    const k = fakeKeychain();
    setKeychainForTests(k);
    const creds = { url: 'https://devforge.example', token: 'dfp_secret_token_value', email: 'dev@example.com', createdAt: new Date().toISOString() };
    assert.equal(writeCredentials(creds), 'secret-service');
    const onDisk = readFileSync(join(home, 'credentials.json'), 'utf8');
    assert.ok(!onDisk.includes('dfp_secret_token_value'), 'token not in the file');
    assert.equal(readCredentials()!.token, 'dfp_secret_token_value');
    k.items.clear();
    assert.throws(() => readCredentials(), /could not be read/);
    assert.equal(deleteCredentials(), true);

    setKeychainForTests(null);
    assert.equal(writeCredentials(creds), 'file');
    assert.ok(readFileSync(join(home, 'credentials.json'), 'utf8').includes('dfp_secret_token_value'));
    process.env.DEVFORGE_CREDENTIAL_STORE = 'keychain';
    assert.throws(() => writeCredentials(creds), /no OS keychain/);
    process.env.DEVFORGE_CREDENTIAL_STORE = 'file';
    setKeychainForTests(fakeKeychain());
    assert.equal(writeCredentials(creds), 'file');
  } finally {
    setKeychainForTests(undefined);
    if (prev.h === undefined) delete process.env.DEVFORGE_HOME;
    else process.env.DEVFORGE_HOME = prev.h;
    if (prev.s === undefined) delete process.env.DEVFORGE_CREDENTIAL_STORE;
    else process.env.DEVFORGE_CREDENTIAL_STORE = prev.s;
  }
});
