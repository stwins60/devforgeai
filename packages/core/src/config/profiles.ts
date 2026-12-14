import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DevForgeError } from '../errors.js';
import {
  DEFAULT_PROFILE,
  activeProfile,
  activeProfileFile,
  devforgeBase,
  isValidProfileName,
  profileExists,
  profileHome,
  writeFileAtomic,
} from './paths.js';

/**
 * Profiles: separate DevForge identities on one machine (e.g. work and personal). Each has its own user
 * config, platform login, synced org policy, sessions and evidence. Pick one per terminal with
 * DEVFORGE_PROFILE / --profile, or set the default for new terminals with `devforge profile use`.
 */
export interface ProfileInfo {
  name: string;
  home: string;
  active: boolean;
  /** Login metadata only (never the token). */
  login?: { email: string; url: string };
  hasConfig: boolean;
}

function loginOf(home: string): ProfileInfo['login'] {
  const p = join(home, 'credentials.json');
  if (!existsSync(p)) return undefined;
  try {
    const c = JSON.parse(readFileSync(p, 'utf8')) as { email?: unknown; url?: unknown };
    return typeof c.email === 'string' && typeof c.url === 'string' ? { email: c.email, url: c.url } : undefined;
  } catch {
    return undefined;
  }
}

export function listProfiles(env: NodeJS.ProcessEnv = process.env): ProfileInfo[] {
  const dir = join(devforgeBase(env), 'profiles');
  const named = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && isValidProfileName(d.name) && d.name !== DEFAULT_PROFILE)
        .map((d) => d.name)
        .sort()
    : [];
  let current = DEFAULT_PROFILE;
  try {
    current = activeProfile(env).name;
  } catch {
    /* DEVFORGE_PROFILE names a missing profile: list anyway, nothing marked active */
    current = '';
  }
  return [DEFAULT_PROFILE, ...named].map((name) => {
    const home = profileHome(name, env);
    return { name, home, active: name === current, login: loginOf(home), hasConfig: existsSync(join(home, 'config.yaml')) };
  });
}

/** Create a profile. `from` copies that profile's user config (settings only: never its login or history). */
export function createProfile(name: string, opts: { from?: string } = {}, env: NodeJS.ProcessEnv = process.env): ProfileInfo {
  if (!isValidProfileName(name)) throw new DevForgeError('usage', `Invalid profile name "${name}": use 1-32 lowercase letters, digits, "-" or "_".`);
  if (profileExists(name, env)) throw new DevForgeError('usage', `Profile "${name}" already exists.`, `Switch to it: devforge profile use ${name}`);
  if (opts.from !== undefined && !profileExists(opts.from, env)) throw new DevForgeError('not_found', `Profile "${opts.from}" does not exist.`);
  const home = profileHome(name, env);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (opts.from !== undefined) {
    const src = join(profileHome(opts.from, env), 'config.yaml');
    if (existsSync(src)) copyFileSync(src, join(home, 'config.yaml'));
  }
  return { name, home, active: false, hasConfig: existsSync(join(home, 'config.yaml')) };
}

/** Make a profile the default for new terminals (DEVFORGE_PROFILE still wins where it is set). */
export function setActiveProfile(name: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!profileExists(name, env)) throw new DevForgeError('not_found', `Profile "${name}" does not exist.`, `Create it: devforge profile create ${name}`);
  writeFileAtomic(activeProfileFile(env), `${name}\n`, 0o600);
}

/**
 * Delete a named profile and everything in it (config, sessions, evidence). Refuses the default profile,
 * the active one, and one that is still logged in (log out first so its token is revoked on the server).
 */
export function deleteProfile(name: string, env: NodeJS.ProcessEnv = process.env): string {
  if (name === DEFAULT_PROFILE) throw new DevForgeError('usage', 'The default profile cannot be deleted. Use `devforge data purge` to clear its data.');
  if (!profileExists(name, env)) throw new DevForgeError('not_found', `Profile "${name}" does not exist.`);
  let current: string | undefined;
  try {
    current = activeProfile(env).name;
  } catch {
    current = undefined;
  }
  if (current === name) throw new DevForgeError('usage', `Profile "${name}" is in use here.`, 'Switch first: devforge profile use default (and unset DEVFORGE_PROFILE).');
  const home = profileHome(name, env);
  const login = loginOf(home);
  if (login) throw new DevForgeError('usage', `Profile "${name}" is logged in as ${login.email}.`, `Log out first so the token is revoked: devforge --profile ${name} logout`);
  rmSync(home, { recursive: true, force: true });
  return home;
}
