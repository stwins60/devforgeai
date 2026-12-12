import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveConfig } from '../src/config/loader.js';
import type { ResolvedConfig } from '../src/config/schema.js';

export function tempDir(prefix = 'devforge-test-'): string {
  return mkdtempSync(join(process.env.DEVFORGE_TEST_TMP ?? tmpdir(), prefix));
}

/** Create a git repo with the given files committed. */
export function makeRepo(files: Record<string, string>, commit = true): string {
  const root = tempDir('devforge-repo-');
  for (const [p, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), content);
  }
  const g = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  g('init', '-q');
  g('config', 'user.email', 'test@example.com');
  g('config', 'user.name', 'Test');
  if (commit) {
    g('add', '-A');
    g('commit', '-qm', 'init');
  }
  return root;
}

export function testEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const home = tempDir('devforge-home-');
  return { PATH: process.env.PATH, HOME: home, DEVFORGE_HOME: home, ...extra };
}

export function config(root: string, env = testEnv({ DEVFORGE_PROVIDER: 'mock' })): ResolvedConfig {
  return resolveConfig(root, {}, env);
}
