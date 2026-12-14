import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PROFILE, activeProfile, devforgeHome, DevForgeError } from '@devforge/core';
import { detectKeychain, type Keychain, type KeychainKind } from './keychain.js';

/**
 * Platform login credentials. Metadata lives in its own 0600 file under DEVFORGE_HOME — never in
 * config.yaml. The token itself goes to the OS keychain when one works (DEVFORGE_CREDENTIAL_STORE=auto,
 * the default), else stays in that file. It is never sent anywhere except the platform that issued it.
 */
export interface Credentials {
  url: string;
  token: string;
  email: string;
  createdAt: string;
}

interface StoredCredentials {
  url: string;
  email: string;
  createdAt: string;
  token?: string;
  tokenStore?: 'file' | KeychainKind;
  /** Windows DPAPI ciphertext (only decryptable by this Windows user). */
  tokenProtected?: string;
  /** Keychain account name (the URL, plus the profile for named profiles). Older files: the URL. */
  account?: string;
}

/** Each profile gets its own keychain entry, so two profiles on the same platform don't share a token. */
function keychainAccount(url: string): string {
  const p = activeProfile().name;
  return p === DEFAULT_PROFILE ? url : `${url}#profile=${p}`;
}

export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(devforgeHome(env), 'credentials.json');
}

/** DEVFORGE_CREDENTIAL_STORE: auto (default) | keychain (required) | file. */
function storeMode(env: NodeJS.ProcessEnv = process.env): 'auto' | 'keychain' | 'file' {
  const v = (env.DEVFORGE_CREDENTIAL_STORE ?? 'auto').toLowerCase();
  if (v === 'auto' || v === 'keychain' || v === 'file') return v;
  throw new DevForgeError('config_invalid', `DEVFORGE_CREDENTIAL_STORE must be auto, keychain or file (got "${v}").`);
}

let keychainOverride: Keychain | null | undefined;
/** Tests inject a fake keychain (null = none available). */
export function setKeychainForTests(k: Keychain | null | undefined): void {
  keychainOverride = k;
}
const keychain = (): Keychain | undefined => (keychainOverride === undefined ? detectKeychain() : keychainOverride ?? undefined);

function readStored(): StoredCredentials | null {
  const p = credentialsPath();
  if (!existsSync(p)) return null;
  try {
    const c = JSON.parse(readFileSync(p, 'utf8')) as Partial<StoredCredentials>;
    if (typeof c.url === 'string' && typeof c.email === 'string') return c as StoredCredentials;
  } catch {
    /* fall through */
  }
  throw new DevForgeError('config_invalid', `Unreadable credentials file ${p}.`, 'Run `devforge logout` then `devforge login`.');
}

export function readCredentials(): Credentials | null {
  const s = readStored();
  if (!s) return null;
  let token: string | null | undefined = s.token;
  if (s.tokenStore && s.tokenStore !== 'file') {
    const k = keychain();
    token = k && k.kind === s.tokenStore ? k.get(s.account ?? s.url, s.tokenProtected) : null;
    if (!token) throw new DevForgeError('not_authenticated', `Your login token could not be read from the ${s.tokenStore}.`, 'Run `devforge login --force`.');
  }
  if (typeof token !== 'string') throw new DevForgeError('config_invalid', `Unreadable credentials file ${credentialsPath()}.`, 'Run `devforge logout` then `devforge login`.');
  return { url: s.url, email: s.email, createdAt: s.createdAt, token };
}

function writeStored(s: StoredCredentials): void {
  const dir = devforgeHome();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = credentialsPath();
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, p);
}

/** Save credentials. Returns where the token went ('file' or the keychain kind). */
export function writeCredentials(c: Credentials): 'file' | KeychainKind {
  const mode = storeMode();
  const base = { url: c.url, email: c.email, createdAt: c.createdAt };
  if (mode !== 'file') {
    const k = keychain();
    if (k) {
      const account = keychainAccount(c.url);
      try {
        const opaque = k.set(account, c.token);
        // Read back before trusting it (a locked or broken keychain may accept writes silently).
        if (k.get(account, opaque || undefined) === c.token) {
          writeStored({ ...base, tokenStore: k.kind, account, ...(opaque ? { tokenProtected: opaque } : {}) });
          return k.kind;
        }
        k.delete(account);
      } catch (e) {
        if (mode === 'keychain') throw new DevForgeError('config_invalid', `Could not store the token in the OS keychain: ${(e as Error).message}`);
      }
    } else if (mode === 'keychain') {
      throw new DevForgeError('config_invalid', 'DEVFORGE_CREDENTIAL_STORE=keychain, but no OS keychain is available here.', 'macOS Keychain, Linux secret-tool with a D-Bus session, or Windows DPAPI.');
    }
  }
  writeStored({ ...base, token: c.token, tokenStore: 'file' });
  return 'file';
}

export function deleteCredentials(): boolean {
  const p = credentialsPath();
  if (!existsSync(p)) return false;
  try {
    const s = readStored();
    if (s?.tokenStore && s.tokenStore !== 'file') keychain()?.delete(s.account ?? s.url);
  } catch {
    /* delete the file regardless */
  }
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
