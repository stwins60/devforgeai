import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { stringify as stringifyYaml } from 'yaml';
import { Command } from 'commander';
import {
  DevForgeError,
  LocalStore,
  MODEL_ID_PATTERN,
  WEB_SETTINGS_PROVIDERS,
  isAzureEndpoint,
  modelProviderMismatch,
  preferenceEntries,
  readUserProvider,
  setSettings,
  userConfigPath,
  validateWebPreferences,
  removeSyncedOrgPolicy,
  setUserProvider,
  syncedOrgPolicyPath,
  validateOrgPolicy,
  writeSyncedOrgPolicy,
  type Evidence,
  type Session,
} from '@devforge/core';
import { credentialsPath, deleteCredentials, readCredentials, validatePlatformUrl, writeCredentials, type Credentials } from '../credentials.js';
import { openBrowser } from './dashboard.js';
import { c, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

const DEFAULT_URL = 'http://localhost:3000';
const SESSION_BATCH = 100;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface ApiErrorBody {
  error?: string;
  message?: string;
}

async function call<T>(url: string, path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<{ status: number; data: T & ApiErrorBody }> {
  let res: Response;
  try {
    res = await fetch(new URL(path, url), {
      method: init.method ?? 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new DevForgeError('platform_error', `Could not reach ${url}: ${(e as Error).message}`, 'Check the URL and that the platform is running.');
  }
  let data: T & ApiErrorBody;
  try {
    data = (await res.json()) as T & ApiErrorBody;
  } catch {
    if (res.status === 404) return { status: 404, data: {} as T & ApiErrorBody }; // e.g. an older platform without this route
    throw new DevForgeError('platform_error', `Unexpected response from ${url}${path} (HTTP ${res.status}).`);
  }
  return { status: res.status, data };
}

interface RemoteSettings {
  provider: string;
  model: string;
  baseUrl: string | null;
  updatedAt: string;
}

type SettingsOutcome =
  | { status: 'none' } // signed in, but nothing saved on the web Settings page
  | { status: 'unavailable' } // older platform without Settings
  | { status: 'unchanged'; provider: string; model: string }
  | { status: 'applied' | 'would_apply'; provider: string; model: string; baseUrl: string | null; previous: string | null }
  | { status: 'rejected'; reason: string };

/**
 * Apply the provider/model chosen on the web Settings page to ~/.devforge/config.yaml.
 * The server is not trusted to pick arbitrary endpoints: only hosted presets are accepted, and an endpoint
 * only for Azure on an Azure hostname — so a compromised platform can't redirect your code or your key.
 */
type OrgOutcome =
  | { status: 'unavailable' | 'none' | 'removed' | 'would_remove' }
  | { status: 'applied' | 'would_apply' | 'unchanged'; org: string; path: string }
  | { status: 'rejected'; org: string; reason: string };

/**
 * Organisation policy from the web platform: re-validated locally, stored as org-policy.synced.yaml and
 * merged strictest-wins with any local org policy (so the server can tighten, never loosen). Leaving the
 * organisation removes the synced file on the next sync.
 */
async function syncOrgPolicy(url: string, token: string, dryRun: boolean): Promise<OrgOutcome> {
  const r = await call<{ org: { name: string } | null; policy: unknown; policyUpdatedAt: string | null }>(url, '/api/v1/org', { method: 'GET', token });
  if (r.status === 404) return { status: 'unavailable' };
  if (r.status !== 200) throw new DevForgeError('platform_error', r.data.message ?? `Fetching the organisation policy failed (HTTP ${r.status}).`);
  const path = syncedOrgPolicyPath();
  if (!r.data.org) {
    if (!existsSync(path)) return { status: 'none' };
    if (dryRun) return { status: 'would_remove' };
    removeSyncedOrgPolicy();
    return { status: 'removed' };
  }
  const org = String(r.data.org.name).slice(0, 100);
  const v = validateOrgPolicy(r.data.policy);
  if (!v.ok) return { status: 'rejected', org, reason: v.error };
  const current = existsSync(path) ? readFileSync(path, 'utf8').replace(/^#.*\n/gm, '') : null;
  if (current !== null && current === stringifyYaml(v.policy)) return { status: 'unchanged', org, path };
  if (dryRun) return { status: 'would_apply', org, path };
  writeSyncedOrgPolicy(v.policy, { org, url, updatedAt: r.data.policyUpdatedAt }, process.env);
  return { status: 'applied', org, path };
}

function describeOrg(o: OrgOutcome): string | undefined {
  switch (o.status) {
    case 'applied':
      return c.green(`✓ Organisation policy from ${o.org} applied`) + c.dim(` (${o.path}; it can only make DevForge stricter)`);
    case 'would_apply':
      return `Would apply the organisation policy from ${o.org}.`;
    case 'rejected':
      return c.yellow(`Organisation policy from ${o.org} was rejected and not applied: ${o.reason}`);
    case 'removed':
      return 'Removed the organisation policy (you are no longer in an organisation).';
    case 'would_remove':
      return 'Would remove the organisation policy (you are no longer in an organisation).';
    default:
      return undefined;
  }
}

type PreferencesOutcome =
  | { status: 'none' | 'unavailable' | 'unchanged' }
  | { status: 'applied' | 'would_apply'; changed: string[] }
  | { status: 'rejected'; reason: string };

/** Personal preferences from the web Settings page: only the whitelisted keys, re-validated here. */
function applyRemotePreferences(raw: unknown, dryRun: boolean): PreferencesOutcome {
  if (raw === undefined) return { status: 'unavailable' }; // older platform
  if (raw === null) return { status: 'none' };
  const v = validateWebPreferences(raw);
  if (!v.ok) return { status: 'rejected', reason: v.error };
  const entries = preferenceEntries(v.value);
  if (!entries.length) return { status: 'none' };
  const changed = setSettings(userConfigPath(), entries, 'user', dryRun);
  if (!changed.length) return { status: 'unchanged' };
  return { status: dryRun ? 'would_apply' : 'applied', changed: changed.map((k) => `${k}=${entries.find(([e]) => e === k)![1]}`) };
}

function describePreferences(o: PreferencesOutcome): string | null {
  switch (o.status) {
    case 'applied':
      return c.green('✓ Applied preferences: ') + o.changed.join(', ') + c.dim(` → ${userConfigPath()}`);
    case 'would_apply':
      return 'Would apply preferences: ' + o.changed.join(', ');
    case 'rejected':
      return c.yellow(`Ignored preferences from the platform: ${o.reason}.`);
    default:
      return null;
  }
}

async function fetchRemoteSettings(url: string, token: string): Promise<{ status: number; settings?: RemoteSettings | null; preferences?: unknown }> {
  const r = await call<{ settings: RemoteSettings | null; preferences?: unknown }>(url, '/api/v1/settings', { method: 'GET', token });
  if (r.status === 404) return { status: 404 };
  if (r.status !== 200) throw new DevForgeError('platform_error', r.data.message ?? `Fetching settings failed (HTTP ${r.status}).`);
  return { status: 200, settings: r.data.settings, preferences: r.data.preferences };
}

function applyRemoteSettings(url: string, remote: Awaited<ReturnType<typeof fetchRemoteSettings>>, dryRun: boolean): SettingsOutcome {
  if (remote.status === 404) return { status: 'unavailable' };
  const s = remote.settings;
  if (!s) return { status: 'none' };
  if (!(WEB_SETTINGS_PROVIDERS as readonly string[]).includes(s.provider)) return { status: 'rejected', reason: `unsupported provider "${String(s.provider)}"` };
  if (typeof s.model !== 'string' || !MODEL_ID_PATTERN.test(s.model)) return { status: 'rejected', reason: 'invalid model id' };
  const owner = modelProviderMismatch(s.provider, s.model);
  if (owner) return { status: 'rejected', reason: `"${s.model}" is from ${owner.label}, but the provider is ${s.provider}. Fix it at ${url}/settings` };
  const baseUrl = s.provider === 'azure' ? s.baseUrl : null;
  if (s.provider === 'azure' && (!baseUrl || !isAzureEndpoint(baseUrl))) return { status: 'rejected', reason: 'Azure endpoint must be an https Azure hostname' };

  const current = readUserProvider();
  if (current?.provider === s.provider && current.model === s.model && (current.base_url ?? null) === baseUrl) {
    return { status: 'unchanged', provider: s.provider, model: s.model };
  }
  const previous = current?.provider ? `${current.provider}/${current.model ?? '?'}` : null;
  if (!dryRun) {
    // Keep a custom key variable only when the provider stays the same (it names a variable, never a key).
    const apiKeyEnv = current?.provider === s.provider ? current.api_key_env : undefined;
    setUserProvider({ provider: s.provider, model: s.model, baseUrl: baseUrl ?? undefined, apiKeyEnv });
  }
  return { status: dryRun ? 'would_apply' : 'applied', provider: s.provider, model: s.model, baseUrl, previous };
}

/** Next steps when a sync had nothing to do, so "Synced 0 projects" isn't a dead end. */
function syncHints(summary: { url: string; projects: number; sessions: number }, settings: SettingsOutcome | null): string[] {
  const hints: string[] = [];
  if (summary.projects === 0) {
    hints.push(c.dim('No projects on this machine yet. In a repo, run `devforge init`, then `devforge ask "…"`, and sync again.'));
  } else if (summary.sessions === 0) {
    hints.push(c.dim('No sessions yet. Run `devforge ask "…"` (or explain/review/debug) in a project, then sync again.'));
  }
  if (settings?.status === 'none') {
    hints.push(c.dim(`No model saved on the web yet. Choose one at ${summary.url}/settings, then run \`devforge sync\` to apply it.`));
  }
  return hints;
}

function describeSettings(o: SettingsOutcome): string | null {
  switch (o.status) {
    case 'none':
    case 'unavailable':
      return null;
    case 'unchanged':
      return c.dim(`Model settings unchanged: ${o.provider}/${o.model}.`);
    case 'rejected':
      return c.yellow(`Ignored model settings from the platform: ${o.reason}.`);
    default:
      return (
        (o.status === 'applied' ? c.green('✓ Applied model settings: ') : 'Would apply model settings: ') +
        `${o.provider}/${o.model}${o.baseUrl ? ` at ${o.baseUrl}` : ''}${o.previous ? c.dim(` (was ${o.previous})`) : ''}` +
        (o.status === 'applied' ? c.dim(` → ${userConfigPath()}. Check: devforge provider show`) : '')
      );
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface DeviceStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

export function registerAccountCommands(program: Command, opts: Opts): void {
  program
    .command('login')
    .description('Connect this CLI to your DevForge web account (opens a browser to approve)')
    .option('--url <url>', `platform URL (default: $DEVFORGE_PLATFORM_URL or ${DEFAULT_URL})`)
    .option('--force', 'log in again even if already logged in')
    .action(async (cmd: { url?: string; force?: boolean }) => {
      const o = opts();
      const existing = readCredentials();
      if (existing && !cmd.force) {
        if (o.json) printJson({ loggedIn: true, email: existing.email, url: existing.url, alreadyLoggedIn: true });
        else info(`Already logged in as ${c.bold(existing.email)} on ${existing.url}. Use ${c.cyan('devforge logout')} or ${c.cyan('--force')}.`);
        return;
      }
      const url = validatePlatformUrl(cmd.url ?? process.env.DEVFORGE_PLATFORM_URL ?? existing?.url ?? DEFAULT_URL);
      const start = await call<DeviceStart>(url, '/api/v1/auth/device', { body: { clientName: `DevForge CLI on ${hostname()}`.slice(0, 80) } });
      if (start.status !== 200 || !start.data.deviceCode) {
        throw new DevForgeError('platform_error', start.data.message ?? `Login could not start (HTTP ${start.status}).`);
      }
      const d = start.data;
      info(`To connect this CLI, open:\n\n  ${c.cyan(d.verificationUri)}\n\nand confirm this code: ${c.bold(d.userCode)}\n`);
      if (isInteractive(o)) openBrowser(d.verificationUriComplete);
      info(c.dim('Waiting for approval in the browser… (Ctrl+C to cancel)'));

      let interval = Math.max(1, d.interval) * 1000;
      const deadline = Date.now() + d.expiresIn * 1000;
      while (Date.now() < deadline) {
        await sleep(interval);
        const r = await call<{ accessToken: string; user: { email: string; name: string } }>(url, '/api/v1/auth/token', { body: { deviceCode: d.deviceCode } });
        if (r.status === 200 && r.data.accessToken) {
          if (existing && existing.url === url) {
            // Replace the previous token for this platform.
            await call(url, '/api/v1/auth/revoke', { token: existing.token }).catch(() => undefined);
          }
          const creds: Credentials = { url, token: r.data.accessToken, email: r.data.user.email, createdAt: new Date().toISOString() };
          const where = writeCredentials(creds);
          if (o.json) printJson({ loggedIn: true, email: creds.email, url, tokenStore: where });
          else {
            info(c.green(`✓ Logged in as ${creds.email}.`) + ` Run ${c.cyan('devforge sync')} to upload your progress.`);
            info(c.dim(where === 'file' ? `  Token saved in ${credentialsPath()} (mode 0600).` : `  Token saved in the OS ${where}.`));
          }
          return;
        }
        const err = r.data.error;
        if (err === 'authorization_pending') continue;
        if (err === 'slow_down') {
          interval += 2000;
          continue;
        }
        if (err === 'access_denied') throw new DevForgeError('permission_denied', 'Login was denied in the browser.');
        if (err === 'expired_token') break;
        throw new DevForgeError('platform_error', r.data.message ?? `Login failed (HTTP ${r.status}).`);
      }
      throw new DevForgeError('not_authenticated', 'The login code expired before it was approved.', 'Run `devforge login` again.');
    });

  program
    .command('logout')
    .description('Disconnect this CLI from your DevForge web account (revokes its token)')
    .action(async () => {
      const o = opts();
      const creds = readCredentials();
      if (!creds) {
        if (o.json) printJson({ loggedOut: true, wasLoggedIn: false });
        else info('Not logged in.');
        return;
      }
      let revoked = false;
      try {
        const r = await call<{ revoked: boolean }>(creds.url, '/api/v1/auth/revoke', { token: creds.token });
        revoked = r.status === 200 || r.status === 401; // 401: already revoked from the dashboard
      } catch {
        revoked = false;
      }
      deleteCredentials();
      if (o.json) printJson({ loggedOut: true, wasLoggedIn: true, revokedOnServer: revoked });
      else {
        info(c.green(`✓ Logged out ${creds.email}.`));
        if (!revoked) info(c.yellow(`Could not reach ${creds.url} to revoke the token; revoke it under "Connected CLIs" on the dashboard.`));
      }
    });

  program
    .command('sync')
    .description('Upload your local sessions and competency evidence to your web account')
    .option('--include-transcripts', 'also upload conversation text (default: metadata only)')
    .option('--no-settings', "don't apply the provider/model and preferences chosen on the web Settings page")
    .action(async (cmd: { includeTranscripts?: boolean; settings: boolean }) => {
      const o = opts();
      const creds = readCredentials();
      if (!creds) throw new DevForgeError('not_authenticated', 'Not logged in.', 'Run `devforge login` first.');

      const store = new LocalStore();
      // Local filesystem paths (project roots) are never uploaded.
      const projects = store.listProjects().map((p) => ({ id: p.id, name: p.name }));
      const sessions: Session[] = projects.flatMap((p) => store.listSessions(p.id));
      const evidence: Evidence[] = store.allEvidence();
      const outgoing = sessions.map((s) => (cmd.includeTranscripts ? s : { ...s, messages: [] }));

      const summary = { url: creds.url, projects: projects.length, sessions: sessions.length, evidence: evidence.length, transcripts: Boolean(cmd.includeTranscripts) };
      if (o.dryRun) {
        const remote = cmd.settings ? await fetchRemoteSettings(creds.url, creds.token) : null;
        const settings = remote ? applyRemoteSettings(creds.url, remote, true) : null;
        const preferences = remote ? applyRemotePreferences(remote.status === 404 ? undefined : remote.preferences, true) : null;
        const org = await syncOrgPolicy(creds.url, creds.token, true);
        if (o.json) printJson({ dryRun: true, ...summary, settings, preferences, org });
        else {
          const ol = describeOrg(org);
          if (ol) info(ol);
          info(`Would upload ${plural(summary.projects, 'project')}, ${plural(summary.sessions, 'session')} (${summary.transcripts ? 'with' : 'without'} transcripts) and ${plural(summary.evidence, 'evidence record')} to ${creds.url}.`);
          const line = settings && describeSettings(settings);
          if (line) info(line);
          const pl = preferences && describePreferences(preferences);
          if (pl) info(pl);
          for (const h of syncHints(summary, settings)) info(h);
        }
        return;
      }

      const batches = Math.max(1, Math.ceil(outgoing.length / SESSION_BATCH));
      for (let i = 0; i < batches; i++) {
        const body = {
          projects: i === 0 ? projects : [],
          sessions: outgoing.slice(i * SESSION_BATCH, (i + 1) * SESSION_BATCH),
          evidence: i === 0 ? evidence : [],
        };
        const r = await call(creds.url, '/api/v1/sync', { token: creds.token, body });
        if (r.status === 401) throw new DevForgeError('not_authenticated', 'Your login was revoked or has expired.', 'Run `devforge login --force`.');
        if (r.status !== 200) throw new DevForgeError('platform_error', r.data.message ?? `Sync failed (HTTP ${r.status}).`);
      }
      const remote = cmd.settings ? await fetchRemoteSettings(creds.url, creds.token) : null;
      const settings = remote ? applyRemoteSettings(creds.url, remote, false) : null;
      const preferences = remote ? applyRemotePreferences(remote.status === 404 ? undefined : remote.preferences, false) : null;
      const org = await syncOrgPolicy(creds.url, creds.token, false);
      if (o.json) printJson({ synced: true, ...summary, settings, preferences, org });
      else {
        const ol = describeOrg(org);
        if (ol) info(ol);
        info(
          c.green('✓ Synced') +
            ` ${plural(summary.projects, 'project')}, ${plural(summary.sessions, 'session')}${summary.transcripts ? ' (with transcripts)' : ' (metadata only)'}, ${plural(summary.evidence, 'evidence record')} to ${creds.url}/dashboard`,
        );
        const line = settings && describeSettings(settings);
        if (line) info(line);
        const pl = preferences && describePreferences(preferences);
        if (pl) info(pl);
        for (const h of syncHints(summary, settings)) info(h);
      }
    });
}
