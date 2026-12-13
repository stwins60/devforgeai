import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { DevForgeError } from '../errors.js';
import { findRepoRoot } from '../git/git.js';
import { PROJECT_DIR } from '../config/paths.js';

export interface Workspace {
  root: string;
  isGitRepo: boolean;
  /** Stable local identifier for per-project storage. Not derived from file contents. */
  projectId: string;
}

export function projectIdFor(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 16);
}

/** Locate the workspace root: git top-level, else nearest dir containing .devforge/, else cwd. */
export function resolveWorkspace(cwd: string): Workspace {
  const abs = realpathSync(resolve(cwd));
  const gitRoot = findRepoRoot(abs);
  let root = gitRoot;
  if (!root) {
    let dir = abs;
    for (;;) {
      if (existsSync(resolve(dir, PROJECT_DIR))) {
        root = dir;
        break;
      }
      const parent = resolve(dir, '..');
      if (parent === dir) break;
      dir = parent;
    }
  }
  root = realpathSync(root ?? abs);
  return { root, isGitRepo: Boolean(gitRoot), projectId: projectIdFor(root) };
}

/**
 * Resolve a user/model-supplied path and guarantee it stays inside the workspace,
 * following symlinks (prevents `../` and symlink escapes).
 */
export function safeResolve(root: string, userPath: string): { abs: string; rel: string } {
  if (userPath.includes('\0')) throw new DevForgeError('path_outside_workspace', 'Path contains a NUL byte.');
  // Windows: `name:stream` (NTFS alternate data streams, e.g. `.env::$DATA`) would read a file under a name
  // that no sensitive-file pattern matches. A colon is only legal as a drive designator (`C:`).
  if (process.platform === 'win32' && userPath.replace(/^[A-Za-z]:/, '').includes(':')) {
    throw new DevForgeError('path_outside_workspace', `Path contains ":" (alternate data stream): ${userPath}`);
  }
  const candidate = isAbsolute(userPath) ? userPath : resolve(root, userPath);
  let real: string;
  try {
    // The native realpath canonicalises what Windows treats as aliases: 8.3 short names (ENV~1),
    // trailing dots/spaces (".env."), and letter case. The checks below then see the real name.
    real = realpathSync.native(candidate);
  } catch {
    throw new DevForgeError('not_found', `File not found: ${userPath}`);
  }
  // Canonicalise the root too: on macOS tmpdir lives under /var → /private/var, and a
  // caller-supplied root may contain symlinks. Comparing a realpath to a non-real root
  // would wrongly reject in-workspace files.
  let realRoot: string;
  try {
    realRoot = realpathSync.native(root);
  } catch {
    throw new DevForgeError('not_found', `Workspace root not found: ${root}`);
  }
  const rel = relative(realRoot, real);
  if (rel === '' || rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) {
    throw new DevForgeError('path_outside_workspace', `Path is outside the workspace: ${userPath}`);
  }
  return { abs: real, rel: rel.split(sep).join('/') };
}
