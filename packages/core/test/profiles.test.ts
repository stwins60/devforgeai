import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activeProfile, devforgeHome, orgPolicyPath, userConfigPath, writeFileAtomic } from '../src/config/paths.js';
import { createProfile, deleteProfile, listProfiles, setActiveProfile } from '../src/config/profiles.js';
import { syncedOrgPolicyPath } from '../src/config/org-policy.js';
import { preferenceEntries, validateWebPreferences } from '../src/config/web-preferences.js';
import { toCodeQuality, toJunit, type Finding } from '../src/review/ci.js';

const envFor = (extra: Record<string, string> = {}) => ({ DEVFORGE_HOME: mkdtempSync(join(tmpdir(), 'devforge-prof-')), ...extra }) as NodeJS.ProcessEnv;

test('profiles: default is the base dir; env beats the saved default; synced org policy is per profile, local org policy is not', () => {
  const env = envFor();
  const base = env.DEVFORGE_HOME!;
  assert.deepEqual(activeProfile(env), { name: 'default', source: 'default' });
  assert.equal(devforgeHome(env), base);
  createProfile('work', {}, env);
  createProfile('home', {}, env);
  setActiveProfile('work', env);
  assert.deepEqual(activeProfile(env), { name: 'work', source: 'file' });
  assert.equal(userConfigPath(env), join(base, 'profiles', 'work', 'config.yaml'));
  assert.equal(syncedOrgPolicyPath(env), join(base, 'profiles', 'work', 'org-policy.synced.yaml'));
  assert.equal(orgPolicyPath(env), join(base, 'org-policy.yaml'), 'an installed org policy applies to every profile');
  const e2 = { ...env, DEVFORGE_PROFILE: 'home' };
  assert.deepEqual(activeProfile(e2), { name: 'home', source: 'env' });
  assert.throws(() => activeProfile({ ...env, DEVFORGE_PROFILE: 'missing' }), /does not exist/);
  assert.throws(() => activeProfile({ ...env, DEVFORGE_PROFILE: '../etc' }), /not a valid profile name/);
  assert.throws(() => createProfile('../x', {}, env), /Invalid profile name/);
  assert.deepEqual(listProfiles(env).map((p) => [p.name, p.active]), [['default', false], ['home', false], ['work', true]]);
  // A saved default that was removed by hand falls back to default instead of failing every command.
  writeFileSync(join(base, 'active-profile'), 'gone\n');
  assert.equal(activeProfile(env).name, 'default');
  assert.throws(() => deleteProfile('default', env), /cannot be deleted/);
  deleteProfile('home', env);
  assert.ok(!existsSync(join(base, 'profiles', 'home')));
});

test('writeFileAtomic leaves no temp files and applies the mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'devforge-atomic-'));
  const p = join(dir, 'sub', 'f.yaml');
  writeFileAtomic(p, 'a: 1\n', 0o600);
  writeFileAtomic(p, 'a: 2\n', 0o600);
  assert.deepEqual(readdirSync(join(dir, 'sub')), ['f.yaml']);
  if (process.platform !== 'win32') assert.equal(statSync(p).mode & 0o777, 0o600);
});

test('web preferences: only whitelisted values; assessment is never a default', () => {
  assert.deepEqual(validateWebPreferences({ defaultMode: 'learning', defaultLevel: 3, verification: 'adaptive', sessionRetentionDays: 30 }), {
    ok: true,
    value: { defaultMode: 'learning', defaultLevel: 3, verification: 'adaptive', sessionRetentionDays: 30 },
  });
  assert.equal(validateWebPreferences({ defaultMode: 'assessment' }).ok, false);
  assert.equal(validateWebPreferences({ defaultLevel: 7 }).ok, false);
  assert.equal(validateWebPreferences({ defaultLevel: 2.5 }).ok, false);
  assert.equal(validateWebPreferences({ sessionRetentionDays: 0 }).ok, false);
  assert.equal(validateWebPreferences({ verification: 'always' }).ok, false);
  const none = validateWebPreferences(null);
  assert.ok(none.ok && preferenceEntries(none.value).length === 0);
  const some = validateWebPreferences({ defaultMode: 'pair', shell_execution: 'allow' });
  assert.ok(some.ok);
  assert.deepEqual(preferenceEntries(some.ok ? some.value : (null as never)), [['assistance.default_mode', 'pair']], 'unknown keys are ignored');
});

test('JUnit escapes XML and marks only findings at or above fail-on as failures; Code Quality fingerprints are stable', () => {
  const findings: Finding[] = [
    { severity: 'high', file: 'a<b>.ts', line: 3, title: 'Uses "eval" & <script>', detail: 'x\u0001y', confidence: 'potential' },
    { severity: 'low', file: 'c.ts', title: 'nit', detail: '', confidence: 'verified_from_diff' },
  ];
  const xml = toJunit(findings, 'high', { provider: 'mock', model: 'm' });
  assert.match(xml, /tests="2" failures="1"/);
  assert.match(xml, /file="a&lt;b&gt;.ts"/);
  assert.match(xml, /message="Uses &quot;eval&quot; &amp; &lt;script&gt;"/);
  assert.ok(!xml.includes('\u0001'), 'control characters removed');
  assert.match(toJunit([], 'high', { provider: 'mock', model: 'm' }), /name="No findings"/);
  assert.match(toJunit(findings, 'none', { provider: 'mock', model: 'm' }), /failures="0"/);
  const a = toCodeQuality(findings) as { fingerprint: string; severity: string; location: { lines: { begin: number } } }[];
  assert.deepEqual(a.map((x) => x.severity), ['critical', 'minor']);
  assert.equal(a[1]!.location.lines.begin, 1);
  assert.equal(a[0]!.fingerprint, (toCodeQuality(findings) as { fingerprint: string }[])[0]!.fingerprint);
});
