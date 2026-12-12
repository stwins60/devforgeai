import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { DevForgeError } from '../errors.js';
import { PROVIDER_PRESETS } from '../providers/presets.js';
import { containsSecret } from '../security/secrets.js';
import { ConfigFileSchema, ProviderIdSchema, type ProviderId } from './schema.js';
import { projectConfigPath, userConfigPath } from './paths.js';
import { resolveConfig } from './loader.js';

/**
 * After saving, explain if something else still wins in this directory (project config, env, flags).
 * Returns null when the saved choice is what will actually be used.
 */
export function providerOverrideNotice(root: string | undefined, chosen: { provider: string; model?: string }, env: NodeJS.ProcessEnv = process.env): string | null {
  let effective;
  try {
    effective = resolveConfig(root, {}, env).ai;
  } catch {
    return null;
  }
  if (effective.provider === chosen.provider && (!chosen.model || effective.model === chosen.model)) return null;
  const by = env.DEVFORGE_PROVIDER || env.DEVFORGE_MODEL ? 'DEVFORGE_PROVIDER/DEVFORGE_MODEL in your environment' : root && existsSync(projectConfigPath(root)) ? `the project config (${projectConfigPath(root)})` : 'another setting';
  return `Saved, but ${by} overrides it here: this folder still uses ${effective.provider}/${effective.model || '(no model)'}.`;
}

/** The `ai` section of the user config, if any (no project/env layering). */
export function readUserProvider(env: NodeJS.ProcessEnv = process.env): { provider?: string; model?: string; base_url?: string; api_key_env?: string } | undefined {
  const path = userConfigPath(env);
  if (!existsSync(path)) return undefined;
  const parsed = (parseYaml(readFileSync(path, 'utf8')) as { ai?: Record<string, string> } | null) ?? {};
  return parsed.ai;
}

export interface ProviderSelection {
  provider: string;
  model?: string;
  baseUrl?: string;
  apiKeyEnv?: string;
}

/**
 * Validate a provider choice and write it to the user config (~/.devforge/config.yaml, mode 0600).
 * Provider settings live only in the user config: a repository can't redirect where your code and key go.
 * Shared by `devforge provider set` and the VS Code "Choose Provider and Model" command.
 */
export function setUserProvider(sel: ProviderSelection, env: NodeJS.ProcessEnv = process.env): {
  path: string;
  ai: { provider: ProviderId; model?: string; base_url?: string; api_key_env?: string };
  keyEnv: string;
} {
  const parsedId = ProviderIdSchema.safeParse(sel.provider);
  if (!parsedId.success) throw new DevForgeError('usage', `Unknown provider "${sel.provider}". Use: ${ProviderIdSchema.options.join(', ')}`);
  const id = parsedId.data;
  const preset = PROVIDER_PRESETS[id];
  const model = sel.model?.trim() || preset.defaultModel;
  if (!model) {
    throw new DevForgeError('usage', `${id} requires a model (e.g. ${preset.modelExample}).`, `List what your key can use: devforge provider models ${id}`);
  }
  if (preset.requiresBaseUrl && !sel.baseUrl) throw new DevForgeError('usage', `${id} requires a base URL (e.g. ${preset.baseUrlExample}).`);
  for (const v of [sel.model, sel.baseUrl, sel.apiKeyEnv]) {
    if (v && containsSecret(v)) {
      throw new DevForgeError('config_secret_detected', 'That value looks like a credential. Give the environment variable NAME instead; keys never go in config files.');
    }
  }
  if (sel.baseUrl) {
    let u: URL;
    try {
      u = new URL(sel.baseUrl);
    } catch {
      throw new DevForgeError('usage', `Not a valid URL: ${sel.baseUrl}`);
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (preset.requiresKey && u.protocol !== 'https:' && !local) {
      throw new DevForgeError('usage', 'Use an https:// endpoint (plain http is allowed only for localhost): the API key would be sent unencrypted.');
    }
  }
  const path = userConfigPath(env);
  const existing = existsSync(path) ? ((parseYaml(readFileSync(path, 'utf8')) as Record<string, unknown>) ?? {}) : {};
  const ai = {
    provider: id,
    model,
    ...(sel.baseUrl ? { base_url: sel.baseUrl } : {}),
    ...(sel.apiKeyEnv ? { api_key_env: sel.apiKeyEnv } : {}),
  };
  const next = { version: 1, ...existing, ai };
  ConfigFileSchema.parse(next);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, stringifyYaml(next), { mode: 0o600 });
  return { path, ai, keyEnv: sel.apiKeyEnv ?? preset.keyEnv };
}
