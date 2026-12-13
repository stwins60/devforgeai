import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets, containsSecret } from '../src/security/secrets.js';
import { SensitiveFileMatcher } from '../src/security/sensitive-files.js';
import { globToRegExp } from '../src/context/glob.js';

test('redacts common credential formats', () => {
  const samples = [
    'key = "AKIAIOSFODNN7EXAMPLE"',
    'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    'token: ghp_abcdefghijklmnopqrstuvwxyz0123456789AB',
    'ANTHROPIC=sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
    'password = "hunter2hunter2"',
    'postgres://admin:s3cretpass@db.internal:5432/app',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----',
    'xoxb-1234567890-abcdefghij',
  ];
  for (const s of samples) {
    const r = redactSecrets(s);
    assert.ok(r.findings.length > 0, `should detect: ${s}`);
    assert.match(r.text, /\[REDACTED:/);
  }
  assert.ok(!redactSecrets(samples[5]!).text.includes('s3cretpass'));
  assert.ok(redactSecrets(samples[5]!).text.includes('db.internal'));
});

test('does not flag ordinary code', () => {
  const code = 'const password = getPassword(user);\nfunction tokenize(input: string) { return input.split(" "); }\nconst url = "https://example.com/api";';
  assert.equal(containsSecret(code), false);
});

test('reports line numbers', () => {
  const r = redactSecrets('a\nb\ntoken = "ghp_abcdefghijklmnopqrstuvwxyz0123456789AB"');
  assert.equal(r.findings[0]!.line, 3);
});

test('sensitive file matcher', () => {
  const m = new SensitiveFileMatcher();
  for (const p of ['.env', 'app/.env.production', 'deploy/key.pem', 'infra/terraform.tfstate', 'infra/terraform.tfstate.backup', 'home/.ssh/id_rsa', 'config/secrets/db.yaml', 'k8s/db-secret.yaml', '.aws/credentials', 'prod.tfvars']) {
    assert.ok(m.isSensitive(p), p);
  }
  for (const p of ['src/env.ts', '.env.example', 'README.md', 'src/keyboard.ts', 'docs/secrets-management.md']) {
    assert.ok(!m.isSensitive(p), p);
  }
  assert.ok(new SensitiveFileMatcher(['internal/**']).isSensitive('internal/x.ts'));
});

test('glob semantics', () => {
  assert.ok(globToRegExp('*.log').test('a/b/c.log'));
  assert.ok(globToRegExp('/build').test('build/x.js'));
  assert.ok(!globToRegExp('/build').test('src/build/x.js'));
  assert.ok(globToRegExp('docs/**/*.md').test('docs/a/b/c.md'));
  assert.ok(globToRegExp('docs/**/*.md').test('docs/c.md'));
  assert.ok(globToRegExp('tmp/').test('tmp/file'));
});

test('sensitive files match case-insensitively (Windows and macOS filesystems)', () => {
  const m = new SensitiveFileMatcher();
  for (const p of ['.ENV', 'app/.Env.Local', 'certs/Server.PEM', 'Secrets/db.txt', 'infra/PROD.TFSTATE', 'config/Credentials.json']) assert.ok(m.isSensitive(p), p);
  assert.ok(!m.isSensitive('.ENV.EXAMPLE'), 'example files stay allowed');
});

test('Windows ACL plan: current user only, no inheritance, icacls by absolute path', async () => {
  const { windowsAclArgs, restrictDirToUser } = await import('../src/security/acl.js');
  const plan = windowsAclArgs('C:\\Users\\dev\\.devforge', { USERNAME: 'dev', USERDOMAIN: 'CORP', SystemRoot: 'C:\\Windows' })!;
  assert.match(plan.file, /System32.icacls\.exe$/);
  assert.deepEqual(plan.args, ['C:\\Users\\dev\\.devforge', '/inheritance:r', '/grant:r', 'CORP\\dev:(OI)(CI)F', '/Q']);
  assert.equal(windowsAclArgs('x', { USERNAME: 'a"b' }), undefined);
  assert.equal(restrictDirToUser('/tmp', 'linux'), false, 'no-op off Windows');
});
