import { spawnSync } from 'node:child_process';

/**
 * Read-only git helpers. These run fixed argv (no shell) and are classified low-risk;
 * they do not go through the approval flow but are still confined to the repository root.
 */
export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export function git(cwd: string, args: string[], maxBuffer = 20 * 1024 * 1024): GitResult {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? (r.error ? String(r.error) : '') };
}

export function gitAvailable(): boolean {
  return spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
}

export function findRepoRoot(cwd: string): string | undefined {
  const r = git(cwd, ['rev-parse', '--show-toplevel']);
  return r.ok ? r.stdout.trim() : undefined;
}

export function currentBranch(root: string): string | undefined {
  const r = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return r.ok ? r.stdout.trim() : undefined;
}

export interface StatusEntry {
  code: string;
  path: string;
}

export function gitStatus(root: string): StatusEntry[] {
  const r = git(root, ['status', '--porcelain=v1', '-z']);
  if (!r.ok) return [];
  const parts = r.stdout.split('\0').filter(Boolean);
  const out: StatusEntry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const code = p.slice(0, 2);
    out.push({ code, path: p.slice(3) });
    if (code.startsWith('R') || code.startsWith('C')) i++; // skip rename source
  }
  return out;
}

/** List tracked + untracked-but-not-ignored files (respects .gitignore). */
export function listRepoFiles(root: string): string[] | undefined {
  const r = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (!r.ok) return undefined;
  return [...new Set(r.stdout.split('\0').filter(Boolean))];
}

export type DiffTarget = { kind: 'working' } | { kind: 'staged' } | { kind: 'branch'; base: string };

const SAFE_REF = /^[A-Za-z0-9._\/-]{1,200}$/;

export function gitDiff(root: string, target: DiffTarget): GitResult {
  const base = ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '-U5'];
  switch (target.kind) {
    case 'working':
      return git(root, [...base, 'HEAD']);
    case 'staged':
      return git(root, [...base, '--cached']);
    case 'branch':
      if (!SAFE_REF.test(target.base) || target.base.startsWith('-')) {
        return { ok: false, stdout: '', stderr: `Invalid branch name: ${target.base}` };
      }
      return git(root, [...base, `${target.base}...HEAD`]);
  }
}
