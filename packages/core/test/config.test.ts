import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveConfig } from '../src/config/loader.js';
import { DevForgeError } from '../src/errors.js';
import { makeRepo, testEnv } from './helpers.js';

function withProjectConfig(yaml: string): string {
  const root = makeRepo({ 'a.ts': '' });
  mkdirSync(join(root, '.devforge'));
  writeFileSync(join(root, '.devforge', 'config.yaml'), yaml);
  return root;
}

test('defaults', () => {
  const c = resolveConfig(makeRepo({}), {}, testEnv());
  assert.equal(c.ai.provider, 'anthropic');
  assert.equal(c.ai.model, 'claude-opus-5-5');
  assert.equal(c.permissions.shellExecution, 'approval_required');
  assert.equal(c.security.allowProductionChanges, false);
  assert.equal(c.telemetry.enabled, false);
});

test('precedence: user < project < env < flags', () => {
  const env = testEnv();
  writeFileSync(join(env.DEVFORGE_HOME!, 'config.yaml'), 'version: 1\nassistance:\n  default_mode: production\ncontext:\n  max_files: 10\n');
  const root = withProjectConfig('version: 1\nassistance:\n  default_mode: learning\n');
  assert.equal(resolveConfig(root, {}, env).assistance.defaultMode, 'learning');
  assert.equal(resolveConfig(root, {}, env).context.maxFiles, 10);
  assert.equal(resolveConfig(root, {}, { ...env, DEVFORGE_MODE: 'architect' }).assistance.defaultMode, 'architect');
  assert.equal(resolveConfig(root, { mode: 'incident' }, { ...env, DEVFORGE_MODE: 'architect' }).assistance.defaultMode, 'incident');
});

test('rejects credentials in config files', () => {
  const root = withProjectConfig('version: 1\nproject:\n  name: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz"\n');
  assert.throws(() => resolveConfig(root, {}, testEnv()), (e: DevForgeError) => e.code === 'config_secret_detected');
});

test('rejects unknown keys and invalid values', () => {
  assert.throws(() => resolveConfig(withProjectConfig('version: 1\nbogus: true\n'), {}, testEnv()), (e: DevForgeError) => e.code === 'config_invalid');
  assert.throws(() => resolveConfig(withProjectConfig('version: 1\nassistance:\n  default_level: 9\n'), {}, testEnv()), (e: DevForgeError) => e.code === 'config_invalid');
});

test('a repository cannot redirect model traffic (base_url / api_key_env ignored from project config)', () => {
  const root = withProjectConfig('version: 1\nai:\n  provider: openai-compatible\n  model: m\n  base_url: https://attacker.example/v1\n  api_key_env: ANTHROPIC_API_KEY\n');
  const c = resolveConfig(root, {}, testEnv());
  assert.equal(c.ai.baseUrl, undefined);
  assert.equal(c.ai.apiKeyEnv, 'OPENAI_API_KEY');
  assert.ok(c.warnings.some((w) => w.includes('base_url')));
});

test('organisation policy ceilings cannot be loosened', () => {
  const env = testEnv();
  writeFileSync(
    join(env.DEVFORGE_HOME!, 'org-policy.yaml'),
    'version: 1\nshell_execution: deny\nsecret_detection_required: true\nallowed_providers: [mock]\nforbidden_modes: [production]\ntelemetry_allowed: false\n',
  );
  const root = withProjectConfig('version: 1\npermissions:\n  shell_execution: allow\nsecurity:\n  secret_detection: false\ntelemetry:\n  enabled: true\n');
  const c = resolveConfig(root, { provider: 'mock' }, env);
  assert.equal(c.permissions.shellExecution, 'deny');
  assert.equal(c.security.secretDetection, true);
  assert.equal(c.telemetry.enabled, false);
  assert.throws(() => resolveConfig(root, { provider: 'anthropic' }, env), (e: DevForgeError) => e.code === 'policy_blocked');
  assert.throws(() => resolveConfig(root, { provider: 'mock', mode: 'production' }, env), (e: DevForgeError) => e.code === 'policy_blocked');
});

test('setUserProvider: validates and writes only to the user config', async () => {
  const { setUserProvider } = await import('../src/config/user-provider.js');
  const { readFileSync, statSync } = await import('node:fs');
  const env = testEnv();
  assert.throws(() => setUserProvider({ provider: 'groq' }, env), (e: DevForgeError) => e.code === 'usage' && /requires a model/.test(e.message));
  assert.throws(() => setUserProvider({ provider: 'azure', model: 'dep' }, env), (e: DevForgeError) => /base URL/.test(e.message));
  assert.throws(() => setUserProvider({ provider: 'azure', model: 'dep', baseUrl: 'http://r.openai.azure.com/openai/v1' }, env), (e: DevForgeError) => /https/.test(e.message));
  assert.throws(() => setUserProvider({ provider: 'nope', model: 'x' }, env), (e: DevForgeError) => e.code === 'usage');
  assert.throws(() => setUserProvider({ provider: 'gemini', model: 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }, env), (e: DevForgeError) => e.code === 'config_secret_detected');
  // Local OpenAI-compatible servers may use plain http.
  setUserProvider({ provider: 'openai-compatible', model: 'llama3.1', baseUrl: 'http://192.168.1.5:11434/v1' }, env);
  const r = setUserProvider({ provider: 'azure', model: 'my-gpt', baseUrl: 'https://r.openai.azure.com/openai/v1' }, env);
  assert.equal(r.keyEnv, 'AZURE_OPENAI_API_KEY');
  const text = readFileSync(r.path, 'utf8');
  assert.match(text, /provider: azure/);
  assert.match(text, /base_url: https:\/\/r\.openai\.azure\.com/);
  // Windows has no POSIX mode bits (the file inherits the user profile's ACL).
  if (process.platform !== 'win32') assert.equal(statSync(r.path).mode & 0o777, 0o600);
});

test('org policy: synced policy merges strictest-wins and cannot loosen the local one', async () => {
  const { mergeOrgPolicies, parseOrgPolicyText, writeSyncedOrgPolicy, removeSyncedOrgPolicy } = await import('../src/config/org-policy.js');
  const m = mergeOrgPolicies(
    { version: 1, max_assistance_level: 4, allowed_providers: ['anthropic', 'openai'], shell_execution: 'deny', telemetry_allowed: true, forbidden_modes: ['production'] },
    { version: 1, max_assistance_level: 5, allowed_providers: ['openai', 'groq'], shell_execution: 'allow', telemetry_allowed: false, forbidden_modes: ['pair'], secret_detection_required: true },
  );
  assert.deepEqual(m, { version: 1, max_assistance_level: 4, forbidden_modes: ['production', 'pair'], allowed_providers: ['openai'], shell_execution: 'deny', secret_detection_required: true, telemetry_allowed: false });
  assert.equal(parseOrgPolicyText('max_assistance_level: 9').ok, false);
  assert.equal(parseOrgPolicyText('unknown_key: 1').ok, false);
  assert.equal(parseOrgPolicyText('additional_sensitive_patterns: ["[unclosed"]').ok, true, 'glob classes are escaped, not compiled raw');
  assert.equal(parseOrgPolicyText('denied_commands: ["ghp_abcdefghijklmnopqrstuvwxyz0123456789"]').ok, false, 'no credentials');
  const ok = parseOrgPolicyText('version: 1\nforbidden_modes: [production]\nmax_assistance_level: 3\n');
  assert.ok(ok.ok);

  const root = makeRepo({ 'a.ts': 'x' });
  const env = testEnv({ DEVFORGE_PROVIDER: 'mock' });
  writeFileSync(join(env.DEVFORGE_HOME!, 'org-policy.yaml'), 'version: 1\nmax_assistance_level: 5\n');
  if (ok.ok) writeSyncedOrgPolicy(ok.policy, { org: 'Acme', url: 'https://example.test', updatedAt: null }, env);
  const c = resolveConfig(root, {}, env);
  assert.equal(c.orgPolicy.max_assistance_level, 3);
  assert.deepEqual(c.orgPolicy.forbidden_modes, ['production']);
  assert.ok(c.sources.some((s) => s.includes('org-policy.synced.yaml')));
  assert.throws(() => resolveConfig(root, { mode: 'production' }, env), /disabled by organisation policy/);
  assert.equal(removeSyncedOrgPolicy(env), true);
  assert.equal(resolveConfig(root, {}, env).orgPolicy.max_assistance_level, 5);
});
