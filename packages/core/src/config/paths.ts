import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DevForgeError } from '../errors.js';

/**
 * Root of all local DevForge data (the default profile's home). Override with DEVFORGE_HOME (tests and
 * portable installs). Named profiles live under <base>/profiles/<name>.
 */
export function devforgeBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.DEVFORGE_HOME && env.DEVFORGE_HOME.trim() !== '' ? env.DEVFORGE_HOME : join(homedir(), '.devforge');
}

export const DEFAULT_PROFILE = 'default';
export const PROFILE_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const ACTIVE_PROFILE_FILE = 'active-profile';

export function isValidProfileName(name: string): boolean {
  return PROFILE_NAME_PATTERN.test(name);
}

/** Home directory of a profile. The default profile is the base directory itself (backward compatible). */
export function profileHome(name: string, env: NodeJS.ProcessEnv = process.env): string {
  if (name === DEFAULT_PROFILE) return devforgeBase(env);
  if (!isValidProfileName(name)) throw new DevForgeError('usage', `Invalid profile name "${name}": use 1-32 lowercase letters, digits, "-" or "_".`);
  return join(devforgeBase(env), 'profiles', name);
}

export function profileExists(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return name === DEFAULT_PROFILE || (isValidProfileName(name) && existsSync(profileHome(name, env)));
}

export function activeProfileFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(devforgeBase(env), ACTIVE_PROFILE_FILE);
}

export interface ActiveProfile {
  name: string;
  /** env: DEVFORGE_PROFILE (this terminal only); file: `devforge profile use`; default: neither set. */
  source: 'env' | 'file' | 'default';
}

/**
 * The profile in effect: DEVFORGE_PROFILE (per terminal, also set by --profile) wins over the saved default
 * from `devforge profile use`. A saved default that no longer exists falls back to the default profile.
 */
export function activeProfile(env: NodeJS.ProcessEnv = process.env): ActiveProfile {
  const fromEnv = env.DEVFORGE_PROFILE?.trim();
  if (fromEnv) {
    if (!isValidProfileName(fromEnv)) throw new DevForgeError('usage', `DEVFORGE_PROFILE="${fromEnv}" is not a valid profile name.`);
    if (!profileExists(fromEnv, env)) {
      throw new DevForgeError('not_found', `Profile "${fromEnv}" does not exist (from DEVFORGE_PROFILE / --profile).`, `Create it: devforge profile create ${fromEnv}`);
    }
    return { name: fromEnv, source: 'env' };
  }
  const file = activeProfileFile(env);
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim();
    if (saved && isValidProfileName(saved) && profileExists(saved, env)) return { name: saved, source: saved === DEFAULT_PROFILE ? 'default' : 'file' };
  }
  return { name: DEFAULT_PROFILE, source: 'default' };
}

/** Home of the active profile: config, credentials, sessions and evidence all live here. */
export function devforgeHome(env: NodeJS.ProcessEnv = process.env): string {
  return profileHome(activeProfile(env).name, env);
}

/** Write via a temp file + rename so concurrent DevForge processes never see a half-written file. */
export function writeFileAtomic(path: string, data: string, mode?: number): void {
  mkdirSync(dirname(path), { recursive: true, ...(mode !== undefined ? { mode: 0o700 } : {}) });
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  writeFileSync(tmp, data, mode !== undefined ? { mode } : undefined);
  if (mode !== undefined) chmodSync(tmp, mode);
  renameSync(tmp, path);
}

export const PROJECT_DIR = '.devforge';
export const PROJECT_CONFIG_FILE = 'config.yaml';
export const IGNORE_FILE = '.devforgeignore';
export const INSTRUCTIONS_FILE = 'DEVFORGE.md';

export function userConfigPath(env?: NodeJS.ProcessEnv): string {
  return join(devforgeHome(env), 'config.yaml');
}

/**
 * Locally installed organisation policy. Lives in the base directory, not a profile, so that switching
 * profiles can't sidestep it. (The policy synced from the web platform belongs to an account, so it is per
 * profile: see syncedOrgPolicyPath.)
 */
export function orgPolicyPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.DEVFORGE_ORG_POLICY && env.DEVFORGE_ORG_POLICY.trim() !== ''
    ? env.DEVFORGE_ORG_POLICY
    : join(devforgeBase(env), 'org-policy.yaml');
}

export function projectConfigPath(root: string): string {
  return join(root, PROJECT_DIR, PROJECT_CONFIG_FILE);
}
