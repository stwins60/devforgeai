import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.js');

/** Minimal env for a spawned CLI, plus what Windows needs to start processes (SystemRoot, PATHEXT…). */
function cliEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, DEVFORGE_HOME: home, ...extra };
  for (const k of ['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'SystemDrive']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

test('devforge dashboard --json --no-open serves the API with the printed token, then stops on SIGINT', async () => {
  const home = mkdtempSync(join(tmpdir(), 'devforge-dash-'));
  const child = spawn(process.execPath, [BIN, '--json', 'dashboard', '--no-open'], {
    cwd: home,
    env: cliEnv(home),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const out = await new Promise<string>((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('dashboard did not print a URL in time')), 10_000);
      child.stdout.on('data', (d: Buffer) => {
        buf += d.toString();
        try {
          JSON.parse(buf);
          clearTimeout(timer);
          resolve(buf);
        } catch {
          /* wait for the full document */
        }
      });
      child.on('exit', (code) => reject(new Error(`exited early with ${code}`)));
    });
    const { url } = JSON.parse(out) as { url: string };
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#token=/);
    const origin = url.split('/#')[0]!;
    const token = url.split('#token=')[1]!;
    const unauth = await fetch(`${origin}/api/overview`);
    assert.equal(unauth.status, 401);
    const res = await fetch(`${origin}/api/overview`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    const j = (await res.json()) as { totals: { projects: number } };
    assert.equal(j.totals.projects, 0);
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
    child.kill('SIGINT');
    const code = await exited;
    // Windows has no SIGINT delivery between processes: kill() terminates it, so only check that it stopped.
    if (process.platform !== 'win32') assert.equal(code, 0);
  } finally {
    child.kill('SIGKILL');
  }
});

test('devforge dashboard rejects an invalid port with a usage error', async () => {
  const home = mkdtempSync(join(tmpdir(), 'devforge-dash-'));
  const child = spawn(process.execPath, [BIN, 'dashboard', '--no-open', '--port', '99999'], {
    cwd: home,
    env: cliEnv(home),
  });
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  assert.equal(code, 2);
});
