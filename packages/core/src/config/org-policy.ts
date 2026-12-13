import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { globToRegExp } from '../context/glob.js';
import { containsSecret } from '../security/secrets.js';
import { devforgeHome } from './paths.js';
import { OrgPolicySchema, type OrgPolicy } from './schema.js';

/**
 * Organisation policy distribution. An org admin edits the policy on the web platform; `devforge sync`
 * downloads it, re-validates it here and stores it as ~/.devforge/org-policy.synced.yaml. It is merged
 * with any locally managed org-policy.yaml by taking the STRICTER value of every field, so a synced
 * policy can only tighten what the developer's machine allows, never loosen it.
 */
export const SYNCED_ORG_POLICY_FILE = 'org-policy.synced.yaml';

export function syncedOrgPolicyPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(devforgeHome(env), SYNCED_ORG_POLICY_FILE);
}

/** Validate an org policy given as YAML or JSON text (also used by the web platform before saving). */
export function parseOrgPolicyText(text: string): { ok: true; policy: OrgPolicy } | { ok: false; error: string } {
  if (text.length > 20_000) return { ok: false, error: 'Policy is longer than 20,000 characters.' };
  if (containsSecret(text)) return { ok: false, error: 'Policy appears to contain a credential.' };
  let data: unknown;
  try {
    data = text.trim() ? parseYaml(text) : {};
  } catch (e) {
    return { ok: false, error: `Not valid YAML/JSON: ${(e as Error).message.split('\n')[0]}` };
  }
  return validateOrgPolicy(data ?? {});
}

export function validateOrgPolicy(data: unknown): { ok: true; policy: OrgPolicy } | { ok: false; error: string } {
  const parsed = OrgPolicySchema.safeParse(data);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') };
  const p = parsed.data;
  for (const pat of p.additional_sensitive_patterns ?? []) {
    if (pat.length > 200) return { ok: false, error: `additional_sensitive_patterns: "${pat.slice(0, 40)}…" is too long` };
    try {
      globToRegExp(pat);
    } catch {
      return { ok: false, error: `additional_sensitive_patterns: "${pat}" is not a valid pattern` };
    }
  }
  if ((p.denied_commands ?? []).some((c) => c.length > 300)) return { ok: false, error: 'denied_commands entries must be at most 300 characters' };
  return { ok: true, policy: p };
}

const RANK = { deny: 0, approval_required: 1, allow: 2 } as const;
const stricterPerm = <T extends keyof typeof RANK>(a: T | undefined, b: T | undefined): T | undefined =>
  a === undefined ? b : b === undefined ? a : RANK[a] <= RANK[b] ? a : b;
const union = <T>(a?: T[], b?: T[]): T[] | undefined => (a || b ? [...new Set([...(a ?? []), ...(b ?? [])])] : undefined);

/** Strictest combination of two policies. */
export function mergeOrgPolicies(a: OrgPolicy, b: OrgPolicy): OrgPolicy {
  const out: OrgPolicy = { version: 1 };
  const lvl = [a.max_assistance_level, b.max_assistance_level].filter((x): x is number => x !== undefined);
  if (lvl.length) out.max_assistance_level = Math.min(...lvl);
  const fm = union(a.forbidden_modes, b.forbidden_modes);
  if (fm) out.forbidden_modes = fm;
  if (a.allowed_providers && b.allowed_providers) out.allowed_providers = a.allowed_providers.filter((p) => b.allowed_providers!.includes(p));
  else if (a.allowed_providers || b.allowed_providers) out.allowed_providers = a.allowed_providers ?? b.allowed_providers;
  const se = stricterPerm(a.shell_execution, b.shell_execution);
  if (se) out.shell_execution = se;
  const fw = stricterPerm(a.file_write, b.file_write);
  if (fw) out.file_write = fw;
  const dc = union(a.denied_commands, b.denied_commands);
  if (dc) out.denied_commands = dc;
  const sp = union(a.additional_sensitive_patterns, b.additional_sensitive_patterns);
  if (sp) out.additional_sensitive_patterns = sp;
  if (a.secret_detection_required || b.secret_detection_required) out.secret_detection_required = true;
  if (a.telemetry_allowed === false || b.telemetry_allowed === false) out.telemetry_allowed = false;
  else if (a.telemetry_allowed !== undefined || b.telemetry_allowed !== undefined) out.telemetry_allowed = true;
  return out;
}

export function writeSyncedOrgPolicy(policy: OrgPolicy, meta: { org: string; url: string; updatedAt: string | null }, env: NodeJS.ProcessEnv = process.env): string {
  const path = syncedOrgPolicyPath(env);
  mkdirSync(devforgeHome(env), { recursive: true, mode: 0o700 });
  const header = `# Organisation policy for "${meta.org.replace(/[\r\n]/g, ' ')}", synced from ${meta.url} by \`devforge sync\`${meta.updatedAt ? ` (updated ${meta.updatedAt})` : ''}.\n# Do not edit: the next sync replaces it. It can only make DevForge stricter.\n`;
  writeFileSync(path, header + stringifyYaml(policy), { mode: 0o600 });
  return path;
}

export function removeSyncedOrgPolicy(env: NodeJS.ProcessEnv = process.env): boolean {
  const p = syncedOrgPolicyPath(env);
  if (!existsSync(p)) return false;
  rmSync(p);
  return true;
}
