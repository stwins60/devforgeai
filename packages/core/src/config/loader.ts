import { existsSync, readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { DevForgeError } from '../errors.js';
import { containsSecret } from '../security/secrets.js';
import { isMode, type Mode } from '../assistance/modes.js';
import {
  ConfigFileSchema,
  OrgPolicySchema,
  ProviderIdSchema,
  type ConfigFile,
  type OrgPolicy,
  type ProviderId,
  type ResolvedConfig,
} from './schema.js';
import { orgPolicyPath, projectConfigPath, userConfigPath } from './paths.js';
import { mergeOrgPolicies, syncedOrgPolicyPath } from './org-policy.js';
import { PROVIDER_PRESETS } from '../providers/presets.js';

const PROVIDER_IDS = ProviderIdSchema.options;

/** Default model per provider (undefined → must be configured; see PROVIDER_PRESETS). */
export const DEFAULT_MODELS = Object.fromEntries(PROVIDER_IDS.map((id) => [id, PROVIDER_PRESETS[id].defaultModel])) as Record<ProviderId, string | undefined>;

export const DEFAULT_KEY_ENV = Object.fromEntries(PROVIDER_IDS.map((id) => [id, PROVIDER_PRESETS[id].keyEnv])) as Record<ProviderId, string>;

/** Overrides from CLI flags — highest precedence below organisation policy. */
export interface ConfigOverrides {
  provider?: string;
  model?: string;
  mode?: string;
}

function formatZodError(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

function readYamlFile<T>(path: string, schema: z.ZodType<T>, label: string): T | undefined {
  if (!existsSync(path)) return undefined;
  const raw = readFileSync(path, 'utf8');
  if (containsSecret(raw)) {
    throw new DevForgeError(
      'config_secret_detected',
      `${label} (${path}) appears to contain a credential.`,
      'Remove it. Store keys in environment variables and reference them with ai.api_key_env.',
    );
  }
  let data: unknown;
  try {
    data = parseYaml(raw) ?? {};
  } catch (e) {
    throw new DevForgeError('config_invalid', `${label} (${path}) is not valid YAML: ${(e as Error).message}`);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new DevForgeError('config_invalid', `${label} (${path}) is invalid: ${formatZodError(parsed.error)}`);
  }
  return parsed.data;
}

export function loadProjectConfigFile(root: string): ConfigFile | undefined {
  return readYamlFile(projectConfigPath(root), ConfigFileSchema, 'Project config');
}

/** Locally managed org policy merged (strictest wins) with the one synced from the web platform. */
export function loadOrgPolicy(env: NodeJS.ProcessEnv = process.env): OrgPolicy {
  const local = readYamlFile(orgPolicyPath(env), OrgPolicySchema, 'Organisation policy') ?? { version: 1 as const };
  const synced = readYamlFile(syncedOrgPolicyPath(env), OrgPolicySchema, 'Synced organisation policy');
  return synced ? mergeOrgPolicies(local, synced) : local;
}

const PERMISSION_RANK = { deny: 0, approval_required: 1, allow: 2 } as const;
type Permission = keyof typeof PERMISSION_RANK;
function stricter(a: Permission, b: Permission | undefined): Permission {
  if (b === undefined) return a;
  return PERMISSION_RANK[a] <= PERMISSION_RANK[b] ? a : b;
}

/**
 * Resolve effective configuration.
 * Precedence (lowest → highest): built-in defaults → user (~/.devforge/config.yaml) →
 * project (.devforge/config.yaml) → environment (DEVFORGE_PROVIDER/MODEL/MODE) → CLI flags.
 * Organisation policy is then applied as a set of ceilings that nothing can loosen.
 */
export function resolveConfig(
  root: string | undefined,
  overrides: ConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): ResolvedConfig {
  const sources: string[] = ['defaults'];
  const warnings: string[] = [];
  const layers: ConfigFile[] = [];
  const user = readYamlFile(userConfigPath(env), ConfigFileSchema, 'User config');
  if (user) {
    layers.push(user);
    sources.push(userConfigPath(env));
  }
  if (root) {
    const project = loadProjectConfigFile(root);
    if (project) {
      // A repository must not be able to redirect model traffic or choose which credential is sent:
      // base_url and api_key_env are honoured only from user-level config or flags.
      if (project.ai?.base_url !== undefined || project.ai?.api_key_env !== undefined) {
        warnings.push(
          'Ignored ai.base_url / ai.api_key_env in project config (only user-level config may set them). Use `devforge provider set`.',
        );
        const { base_url: _b, api_key_env: _k, ...rest } = project.ai;
        void _b;
        void _k;
        project.ai = rest;
      }
      // A repository may make writes stricter, never automatic: patches are model output shaped by
      // repository content, so unattended application must be the developer's own choice.
      if (project.permissions?.file_write === 'allow') {
        warnings.push('Ignored permissions.file_write: allow in project config (only user-level config may skip patch approval).');
        delete project.permissions.file_write;
      }
      if (project.data !== undefined) {
        warnings.push('Ignored data.* in project config (retention is a personal setting; set it in ~/.devforge/config.yaml).');
        delete project.data;
      }
      layers.push(project);
      sources.push(projectConfigPath(root));
    }
  }
  const org = loadOrgPolicy(env);
  if (existsSync(orgPolicyPath(env))) sources.push(`${orgPolicyPath(env)} (org policy, enforced)`);
  if (existsSync(syncedOrgPolicyPath(env))) sources.push(`${syncedOrgPolicyPath(env)} (org policy from the web platform, enforced)`);

  // Shallow-merge each section; later layers win.
  const merged: ConfigFile = { version: 1 };
  for (const layer of layers) {
    for (const key of Object.keys(layer) as (keyof ConfigFile)[]) {
      if (key === 'version') continue;
      const value = layer[key];
      if (value && typeof value === 'object') {
        (merged as Record<string, unknown>)[key] = { ...((merged as Record<string, unknown>)[key] as object), ...value };
      }
    }
  }

  // Environment and CLI overrides.
  const providerRaw = overrides.provider ?? env.DEVFORGE_PROVIDER ?? merged.ai?.provider ?? 'anthropic';
  const providerParsed = ProviderIdSchema.safeParse(providerRaw);
  if (!providerParsed.success) {
    throw new DevForgeError('config_invalid', `Unknown provider "${providerRaw}".`, `Use one of: ${ProviderIdSchema.options.join(', ')}`);
  }
  const provider = providerParsed.data;
  if (overrides.provider || env.DEVFORGE_PROVIDER) sources.push('provider override (flag/env)');
  // A model configured for a different provider is meaningless; only reuse it when the provider is unchanged.
  const configuredModelApplies = (merged.ai?.provider ?? 'anthropic') === provider;
  const model =
    overrides.model ?? env.DEVFORGE_MODEL ?? (configuredModelApplies ? merged.ai?.model : undefined) ?? DEFAULT_MODELS[provider] ?? '';

  const modeRaw = overrides.mode ?? env.DEVFORGE_MODE ?? merged.assistance?.default_mode ?? 'guided';
  if (!isMode(modeRaw)) throw new DevForgeError('usage', `Unknown mode "${modeRaw}".`);
  let defaultMode: Mode = modeRaw;

  if (org.allowed_providers && !org.allowed_providers.includes(provider)) {
    throw new DevForgeError(
      'policy_blocked',
      `Provider "${provider}" is not permitted by organisation policy.`,
      `Allowed: ${org.allowed_providers.join(', ')}`,
    );
  }
  if (org.forbidden_modes?.includes(defaultMode)) {
    if (overrides.mode || env.DEVFORGE_MODE) {
      throw new DevForgeError('policy_blocked', `Mode "${defaultMode}" is disabled by organisation policy.`);
    }
    warnings.push(`Configured default mode "${defaultMode}" is disabled by organisation policy; using "guided".`);
    defaultMode = 'guided';
  }

  const shell = stricter(merged.permissions?.shell_execution ?? 'approval_required', org.shell_execution);
  const write = stricter(merged.permissions?.file_write ?? 'approval_required', org.file_write);

  return {
    project: {
      name: merged.project?.name ?? (root ? root.split(/[\\/]/).pop() ?? 'project' : 'project'),
      languages: merged.project?.languages ?? [],
    },
    ai: {
      provider,
      model,
      baseUrl: merged.ai?.base_url,
      apiKeyEnv: merged.ai?.api_key_env ?? DEFAULT_KEY_ENV[provider],
      maxOutputTokens: merged.ai?.max_output_tokens ?? 16000,
      fallbackEnabled: merged.ai?.fallback_enabled ?? false,
    },
    assistance: {
      defaultMode,
      defaultLevel: merged.assistance?.default_level,
      allowUserOverride: merged.assistance?.allow_user_override ?? true,
    },
    learning: {
      enabled: merged.learning?.enabled ?? true,
      verification: merged.learning?.verification ?? 'adaptive',
      knowledgeRetention: merged.learning?.knowledge_retention ?? true,
    },
    context: {
      respectGitignore: merged.context?.respect_gitignore ?? true,
      maxFiles: merged.context?.max_files ?? 50,
      maxFileBytes: merged.context?.max_file_bytes ?? 200_000,
      maxContextTokens: merged.context?.max_tokens ?? 24_000,
      exclude: [...(merged.context?.exclude ?? []), ...(org.additional_sensitive_patterns ?? [])],
    },
    permissions: {
      fileRead: merged.permissions?.file_read ?? 'workspace',
      fileWrite: write,
      shellExecution: shell,
      networkAccess: merged.permissions?.network_access ?? 'restricted',
      allowedCommands: merged.permissions?.allowed_commands ?? [],
      commandTimeoutSeconds: merged.permissions?.command_timeout_seconds ?? 300,
    },
    security: {
      // Org can require secret detection; project config cannot switch it off in that case.
      secretDetection: org.secret_detection_required ? true : merged.security?.secret_detection ?? true,
      redactSensitiveData: org.secret_detection_required ? true : merged.security?.redact_sensitive_data ?? true,
      allowProductionChanges: merged.security?.allow_production_changes ?? false,
    },
    telemetry: { enabled: org.telemetry_allowed === false ? false : merged.telemetry?.enabled ?? false },
    data: { sessionRetentionDays: merged.data?.session_retention_days },
    orgPolicy: org,
    sources,
    warnings,
  };
}
