import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

/**
 * OS credential storage for the platform token, without native dependencies:
 * macOS Keychain (`/usr/bin/security`), Linux Secret Service (`secret-tool`, needs a D-Bus session),
 * Windows DPAPI (CurrentUser scope, via Windows PowerShell). Secrets are passed on stdin, never argv.
 */
export type KeychainKind = 'macos-keychain' | 'secret-service' | 'windows-dpapi';

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export type Runner = (file: string, args: string[], input?: string) => RunResult;

export const defaultRunner: Runner = (file, args, input) => {
  const r = spawnSync(file, args, { input, encoding: 'utf8', timeout: 15_000, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') };
};

const SERVICE = 'devforge-ai';
const SAFE_TOKEN = /^[A-Za-z0-9._~+/=-]{8,512}$/;

export interface Keychain {
  kind: KeychainKind;
  /** Store; returns an opaque value to keep in credentials.json (DPAPI ciphertext), or '' when the OS keeps it. */
  set(account: string, secret: string): string;
  get(account: string, stored: string | undefined): string | null;
  delete(account: string): void;
}

function onPath(name: string, env: NodeJS.ProcessEnv): string | undefined {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir && dir.startsWith('/') && existsSync(join(dir, name))) return join(dir, name);
  }
  return undefined;
}

function macos(run: Runner): Keychain {
  const SEC = '/usr/bin/security';
  const q = (s: string) => `"${s.replace(/(["\\])/g, '\\$1')}"`;
  return {
    kind: 'macos-keychain',
    set(account, secret) {
      if (!SAFE_TOKEN.test(secret)) throw new Error('token has unexpected characters');
      // `security -i` reads commands from stdin, so the token never appears in the process list.
      const r = run(SEC, ['-i'], `add-generic-password -U -s ${q(SERVICE)} -a ${q(account)} -w ${q(secret)}\n`);
      if (r.status !== 0 || /error/i.test(r.stderr)) throw new Error(r.stderr.trim() || 'security add-generic-password failed');
      return '';
    },
    get(account) {
      const r = run(SEC, ['find-generic-password', '-s', SERVICE, '-a', account, '-w']);
      return r.status === 0 ? r.stdout.trim() || null : null;
    },
    delete(account) {
      run(SEC, ['delete-generic-password', '-s', SERVICE, '-a', account]);
    },
  };
}

function secretService(run: Runner, tool: string): Keychain {
  return {
    kind: 'secret-service',
    set(account, secret) {
      const r = run(tool, ['store', '--label=DevForge AI platform token', 'service', SERVICE, 'account', account], secret);
      if (r.status !== 0) throw new Error(r.stderr.trim() || 'secret-tool store failed');
      return '';
    },
    get(account) {
      const r = run(tool, ['lookup', 'service', SERVICE, 'account', account]);
      return r.status === 0 ? r.stdout.replace(/\r?\n$/, '') || null : null;
    },
    delete(account) {
      run(tool, ['clear', 'service', SERVICE, 'account', account]);
    },
  };
}

function windowsDpapi(run: Runner, env: NodeJS.ProcessEnv): Keychain {
  const ps = join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const prelude = 'Add-Type -AssemblyName System.Security; $in = [Console]::In.ReadToEnd().Trim();';
  const args = (script: string) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${prelude} ${script}`];
  return {
    kind: 'windows-dpapi',
    set(_account, secret) {
      const r = run(ps, args("$b = [Text.Encoding]::UTF8.GetBytes($in); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser'))"), secret);
      const blob = r.stdout.trim();
      if (r.status !== 0 || !/^[A-Za-z0-9+/=]{16,}$/.test(blob)) throw new Error(r.stderr.trim() || 'DPAPI protect failed');
      return blob;
    },
    get(_account, stored) {
      if (!stored) return null;
      const r = run(ps, args("[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($in), $null, 'CurrentUser'))"), stored);
      return r.status === 0 ? r.stdout.trim() || null : null;
    },
    delete() {
      /* ciphertext lives in credentials.json, which the caller deletes */
    },
  };
}

/** The OS keychain for this platform, or undefined when none is usable here. */
export function detectKeychain(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, run: Runner = defaultRunner): Keychain | undefined {
  if (platform === 'darwin') return existsSync('/usr/bin/security') ? macos(run) : undefined;
  if (platform === 'win32') return windowsDpapi(run, env);
  if (platform === 'linux') {
    const tool = onPath('secret-tool', env);
    return tool && env.DBUS_SESSION_BUS_ADDRESS ? secretService(run, tool) : undefined;
  }
  return undefined;
}

export { macos as _macos, secretService as _secretService, windowsDpapi as _windowsDpapi };
