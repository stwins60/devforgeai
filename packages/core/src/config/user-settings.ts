import { existsSync, readFileSync } from 'node:fs';
import { isMap, parseDocument, parse as parseYaml, type Document } from 'yaml';
import { z } from 'zod';
import { DevForgeError } from '../errors.js';
import { containsSecret } from '../security/secrets.js';
import { ConfigFileSchema } from './schema.js';
import { writeFileAtomic } from './paths.js';

/**
 * `devforge config get|set|unset|keys`: edit one setting in the user config (the active profile's
 * config.yaml) or a project's .devforge/config.yaml. Edits keep comments, are validated against the config
 * schema before anything is written, and refuse values that look like credentials.
 */

/** Settings that only make sense per user; a repository cannot set them (the loader ignores them there too). */
const USER_ONLY_SECTIONS = new Set(['data']);

export interface SettingKey {
  key: string;
  type: string;
  userOnly: boolean;
}

function describe(t: z.ZodType): string {
  const def = (t as unknown as { def?: { type?: string; innerType?: z.ZodType; element?: z.ZodType; entries?: Record<string, string> } }).def;
  if (!def) return 'value';
  switch (def.type) {
    case 'optional':
    case 'default':
      return def.innerType ? describe(def.innerType) : 'value';
    case 'enum':
      return Object.values(def.entries ?? {}).join(' | ');
    case 'array':
      return `list of ${def.element ? describe(def.element) : 'value'}`;
    case 'literal':
      return 'literal';
    default:
      return def.type ?? 'value';
  }
}

/** Every settable key, e.g. assistance.default_mode, derived from the config schema. */
export function settingKeys(): SettingKey[] {
  const keys: SettingKey[] = [];
  for (const [section, sectionType] of Object.entries(ConfigFileSchema.shape)) {
    if (section === 'version') continue;
    const inner = (sectionType as unknown as { def: { innerType?: z.ZodObject } }).def.innerType;
    if (!inner || !('shape' in inner)) continue;
    for (const [field, t] of Object.entries(inner.shape as Record<string, z.ZodType>)) {
      keys.push({ key: `${section}.${field}`, type: describe(t), userOnly: USER_ONLY_SECTIONS.has(section) });
    }
  }
  return keys;
}

function keyPath(key: string, scope: 'user' | 'project'): string[] {
  const k = settingKeys().find((s) => s.key === key);
  if (!k) throw new DevForgeError('usage', `Unknown setting "${key}".`, 'List them: devforge config keys');
  if (scope === 'project' && k.userOnly) throw new DevForgeError('usage', `${key} is a personal setting and can only be set in your user config (drop --project).`);
  return key.split('.');
}

function load(path: string): Document {
  const doc = existsSync(path) ? parseDocument(readFileSync(path, 'utf8')) : parseDocument('version: 1\n');
  if (doc.errors.length) throw new DevForgeError('config_invalid', `Could not parse ${path}: ${doc.errors[0]!.message}`);
  if (doc.contents !== null && !isMap(doc.contents)) throw new DevForgeError('config_invalid', `${path} is not a YAML mapping.`);
  return doc;
}

function save(path: string, doc: Document, scope: 'user' | 'project'): void {
  const parsed = ConfigFileSchema.safeParse(doc.toJS() ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new DevForgeError('config_invalid', `Invalid value for ${issue?.path.join('.') || 'config'}: ${issue?.message ?? 'rejected by the config schema'}.`);
  }
  // User config is private (0600); a project config is meant to be committed, so keep normal permissions.
  writeFileAtomic(path, doc.toString(), scope === 'user' ? 0o600 : undefined);
}

/** Parse a CLI value as YAML so `true`, `20`, `[npm test, make]` get their natural types. */
export function parseSettingValue(raw: string): unknown {
  if (containsSecret(raw)) {
    throw new DevForgeError('config_secret_detected', 'That value looks like a credential. Config files never hold keys: put the key in an environment variable and set ai.api_key_env to its NAME.');
  }
  try {
    return parseYaml(raw);
  } catch {
    return raw;
  }
}

export function getSetting(path: string, key: string, scope: 'user' | 'project' = 'user'): unknown {
  const p = keyPath(key, scope);
  if (!existsSync(path)) return undefined;
  const v = load(path).getIn(p);
  return v && typeof v === 'object' && 'toJSON' in v ? (v as { toJSON: () => unknown }).toJSON() : v;
}

export function setSetting(path: string, key: string, raw: string, scope: 'user' | 'project' = 'user'): unknown {
  const p = keyPath(key, scope);
  const value = parseSettingValue(raw);
  const doc = load(path);
  doc.setIn(p, value);
  save(path, doc, scope);
  return value;
}

/** Remove a setting. Returns false when it was not set. */
export function unsetSetting(path: string, key: string, scope: 'user' | 'project' = 'user'): boolean {
  const p = keyPath(key, scope);
  if (!existsSync(path)) return false;
  const doc = load(path);
  if (!doc.hasIn(p)) return false;
  doc.deleteIn(p);
  const section = doc.getIn([p[0]!]);
  if (isMap(section) && section.items.length === 0) doc.deleteIn([p[0]!]);
  save(path, doc, scope);
  return true;
}

/**
 * Set several settings in one validated write (used by `devforge sync` for web preferences).
 * Returns the keys whose value actually changed; nothing is written when none did.
 */
export function setSettings(path: string, entries: readonly (readonly [string, string | number | boolean])[], scope: 'user' | 'project' = 'user', dryRun = false): string[] {
  const doc = load(path);
  const changed: string[] = [];
  for (const [key, value] of entries) {
    const p = keyPath(key, scope);
    if (typeof value === 'string' && containsSecret(value)) throw new DevForgeError('config_secret_detected', `Refusing a credential-like value for ${key}.`);
    if (doc.getIn(p) === value) continue;
    doc.setIn(p, value);
    changed.push(key);
  }
  if (changed.length && !dryRun) save(path, doc, scope);
  return changed;
}
