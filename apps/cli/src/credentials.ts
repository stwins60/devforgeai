import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { devforgeHome, DevForgeError } from '@devforge/core';

/**
 * Platform login credentials. Kept in their own 0600 file under DEVFORGE_HOME — never in config.yaml —
 * and never sent anywhere except the platform URL they were issued by.
 */
export interface Credentials {
  url: string;
  token: string;
  email: string;
  createdAt: string;
}

export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(devforgeHome(env), 'credentials.json');
}

export function readCredentials(): Credentials | null {
  const p = credentialsPath();
  if (!existsSync(p)) return null;
  try {
    const c = JSON.parse(readFileSync(p, 'utf8')) as Partial<Credentials>;
    if (typeof c.url === 'string' && typeof c.token === 'string' && typeof c.email === 'string') return c as Credentials;
  } catch {
    /* fall through */
  }
  throw new DevForgeError('config_invalid', `Unreadable credentials file ${p}.`, 'Run `devforge logout` then `devforge login`.');
}

export function writeCredentials(c: Credentials): void {
  const dir = devforgeHome();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = credentialsPath();
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, p);
}

export function deleteCredentials(): boolean {
  const p = credentialsPath();
  if (!existsSync(p)) return false;
  rmSync(p);
  return true;
}

/** https only, except for loopback (local development / Docker). */
export function validatePlatformUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new DevForgeError('usage', `Invalid platform URL "${raw}".`);
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
    throw new DevForgeError('usage', `Platform URL must use https (plain http is allowed only for localhost): ${raw}`);
  }
  if (u.username || u.password) throw new DevForgeError('usage', 'Platform URL must not contain credentials.');
  return u.origin;
}
