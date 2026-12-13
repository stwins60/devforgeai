import { existsSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { DevForgeError } from '../errors.js';

/** How to start a parsed command without a shell. */
export interface SpawnPlan {
  file: string;
  args: string[];
  /** Pass args to CreateProcess untouched (only for the cmd.exe wrapper, which quotes them itself). */
  windowsVerbatimArguments: boolean;
}

export interface PlanEnv {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Directory the command runs in; explicit relative paths (./tools/run.exe) resolve against it. */
  cwd: string;
  isFile?: (path: string) => boolean;
}

/**
 * Characters cmd.exe interprets even inside double quotes (`%VAR%`, `!VAR!`), or that would let an
 * argument break out of its quotes. Batch-file arguments containing any of them are refused.
 */
const CMD_UNSAFE = /[%!"^&|<>()\r\n]/;

const defaultIsFile = (p: string): boolean => {
  try {
    return existsSync(p) && statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Read an environment variable case-insensitively, as Windows does. */
function envGet(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/**
 * Find a program on Windows the way a user expects (`npm` → `npm.cmd`), but only on PATH: unlike
 * CreateProcess/cmd.exe, the current directory (the possibly untrusted repo) is never searched
 * for bare names, so a repo can't plant `npm.cmd` or `git.exe` and have it run instead.
 */
export function resolveWindowsProgram(name: string, opts: PlanEnv): string | undefined {
  const isFile = opts.isFile ?? defaultIsFile;
  const exts = (envGet(opts.env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => ['.com', '.exe', '.bat', '.cmd'].includes(e));
  const hasExt = /\.[^\\/.]+$/.test(name);
  const candidates = (base: string) => (hasExt ? [base] : exts.map((e) => base + e));
  if (/[\\/]/.test(name) || win32.isAbsolute(name)) return candidates(win32.resolve(opts.cwd, name)).find(isFile);
  const dirs = (envGet(opts.env, 'PATH') ?? '').split(';').filter((d) => d && win32.isAbsolute(d));
  for (const dir of dirs) {
    const hit = candidates(win32.join(dir, name)).find(isFile);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Turn argv into a spawn call that never goes through a shell's parser with user-controlled text.
 * - POSIX: run the program directly.
 * - Windows .exe/.com: run it directly (resolved on PATH, never from the current directory).
 * - Windows .cmd/.bat (npm, yarn, pnpm…): these can only run under cmd.exe. Each argument is quoted, and
 *   arguments containing characters cmd.exe would still interpret are refused.
 */
export function planSpawn(argv: string[], opts: PlanEnv): SpawnPlan {
  const [name, ...rest] = argv;
  if (!name) throw new DevForgeError('usage', 'Empty command.');
  if (opts.platform !== 'win32') return { file: name, args: rest, windowsVerbatimArguments: false };

  const resolved = resolveWindowsProgram(name, opts);
  if (!resolved) {
    throw new DevForgeError('not_found', `Command not found on PATH: ${name}`, 'Check that it is installed and on PATH. Programs in the project directory must be run with an explicit path, e.g. ./tools/run.exe.');
  }
  if (!/\.(cmd|bat)$/i.test(resolved)) return { file: resolved, args: rest, windowsVerbatimArguments: false };

  for (const a of [resolved, ...rest]) {
    if (CMD_UNSAFE.test(a)) {
      throw new DevForgeError(
        'permission_denied',
        `Argument ${JSON.stringify(a)} contains characters that cmd.exe would interpret (% ! " ^ & | < > ( )).`,
        `${name} is a batch file on Windows, which can only run through cmd.exe. Remove those characters, or run a script that takes no such arguments.`,
      );
    }
  }
  const quoted = [resolved, ...rest].map((a) => `"${a}"`).join(' ');
  const comspec = envGet(opts.env, 'COMSPEC') ?? 'cmd.exe';
  // /d: skip AutoRun registry commands · /s /c "…": run exactly this line · /v:off: no !VAR! expansion.
  return { file: comspec, args: ['/d', '/v:off', '/s', '/c', `"${quoted}"`], windowsVerbatimArguments: true };
}
