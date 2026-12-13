import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Windows has no 0700: files under ~/.devforge inherit the profile folder's ACL. This removes
 * inheritance and grants only the current user full control (sub-folders and files included), the
 * equivalent of chmod 700. Runs `icacls` by absolute path (never resolved from the current directory).
 */
export function windowsAclArgs(dir: string, env: NodeJS.ProcessEnv): { file: string; args: string[] } | undefined {
  const user = env.USERNAME;
  if (!user || /["%]/.test(user)) return undefined;
  const principal = env.USERDOMAIN ? `${env.USERDOMAIN}\\${user}` : user;
  return {
    file: join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'),
    args: [dir, '/inheritance:r', '/grant:r', `${principal}:(OI)(CI)F`, '/Q'],
  };
}

const MARKER = '.acl';

/** Best effort, once per DEVFORGE_HOME (a marker file records success). No-op off Windows. */
export function restrictDirToUser(dir: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): boolean {
  if (platform !== 'win32' || existsSync(join(dir, MARKER))) return false;
  const plan = windowsAclArgs(dir, env);
  if (!plan) return false;
  const r = spawnSync(plan.file, plan.args, { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  if (r.status !== 0) return false;
  try {
    writeFileSync(join(dir, MARKER), `icacls ${plan.args.slice(1).join(' ')}\n`);
  } catch {
    /* ignore */
  }
  return true;
}
