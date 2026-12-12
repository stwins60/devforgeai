import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCommand, matchesAllowlist, parseCommand } from '../src/tools/command.js';
import { decide, runCommand, scrubEnv } from '../src/tools/executor.js';
import { LocalStore } from '../src/storage/store.js';
import { DevForgeError } from '../src/errors.js';
import { config, makeRepo, tempDir } from './helpers.js';

test('parseCommand tokenises quotes and refuses shell metacharacters', () => {
  assert.deepEqual(parseCommand('npm run "lint all"'), ['npm', 'run', 'lint all']);
  assert.deepEqual(parseCommand("echo ''"), ['echo', '']);
  for (const bad of ['a; b', 'a | b', 'a && b', 'echo $(id)', 'echo `id`', 'cat < x', 'ls > out', 'rm -rf *', 'a\nb']) {
    assert.throws(() => parseCommand(bad), DevForgeError, bad);
  }
});

test('risk classification', () => {
  const cases: [string, string][] = [
    ['git status', 'low'],
    ['git diff HEAD', 'low'],
    ['kubectl get pods', 'low'],
    ['terraform validate', 'low'],
    ['npm test', 'moderate'],
    ['pytest -q', 'moderate'],
    ['git push origin main', 'high'],
    ['git reset --hard HEAD', 'high'],
    ['rm -rf build', 'high'],
    ['sudo ls', 'high'],
    ['curl https://example.com', 'high'],
    ['bash script.sh', 'high'],
    ['terraform apply', 'high'],
    ['kubectl delete pod x', 'high'],
    ['npm publish', 'high'],
  ];
  for (const [cmd, risk] of cases) assert.equal(classifyCommand(parseCommand(cmd)).risk, risk, cmd);
  assert.equal(classifyCommand(parseCommand('terraform apply')).production, true);
  assert.equal(classifyCommand(parseCommand('/usr/bin/sudo ls')).risk, 'high');
});

test('allowlist matches on argv prefix only', () => {
  assert.equal(matchesAllowlist(['npm', 'test', '--', '--watch=false'], ['npm test']), 'npm test');
  assert.equal(matchesAllowlist(['npm', 'testx'], ['npm test']), undefined);
  assert.equal(matchesAllowlist(['npm'], ['npm test']), undefined);
});

test('env scrubbing removes credentials', () => {
  const env = scrubEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', AWS_REGION: 'y', GITHUB_TOKEN: 'z', DB_PASSWORD: 'p', HOME: '/h' });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH']);
});

function ctx(extraConfig?: (c: ReturnType<typeof config>) => void) {
  const root = makeRepo({ 'a.txt': 'a' });
  const cfg = config(root);
  extraConfig?.(cfg);
  return { root, projectId: '0123456789abcdef', config: cfg, store: new LocalStore(tempDir()) };
}

test('decision chain', async () => {
  const c = ctx((cfg) => (cfg.permissions.allowedCommands = ['node -e']));
  assert.equal((await decide(['node', '-e', '1'], c)).reason, 'allowlist:node -e');
  assert.equal((await decide(['npm', 'test'], c)).reason, 'non_interactive_unapproved');
  assert.equal((await decide(['npm', 'test'], { ...c, approver: async () => true })).reason, 'interactive_approval');
  assert.equal((await decide(['npm', 'test'], { ...c, approver: async () => false })).reason, 'user_declined');
  // High risk never auto-approved by allow-list or policy_allow.
  c.config.permissions.allowedCommands.push('git push');
  c.config.permissions.shellExecution = 'allow';
  assert.equal((await decide(['git', 'push'], c)).allowed, false);
  // Production guard beats interactive approval.
  assert.equal((await decide(['terraform', 'apply'], { ...c, approver: async () => true })).reason, 'production_changes_disabled');
  c.config.permissions.shellExecution = 'deny';
  assert.equal((await decide(['node', '-e', '1'], c)).reason, 'shell_execution_denied');
  c.config.permissions.shellExecution = 'approval_required';
  c.config.orgPolicy.denied_commands = ['node'];
  assert.equal((await decide(['node', '-e', '1'], c)).reason, 'org_policy_denied');
});

test('runCommand executes allow-listed commands without a shell, captures output and audits', async () => {
  const c = ctx((cfg) => (cfg.permissions.allowedCommands = ['node -e']));
  const r = await runCommand({ ...c, command: `node -e "process.stdout.write(String(1+1)); process.exit(3)"` });
  assert.equal(r.stdout, '2');
  assert.equal(r.exitCode, 3);
  const audit = c.store.readAudit();
  assert.equal(audit.at(-1)!.decision, 'allow');
  assert.equal(audit.at(-1)!.exitCode, 3);
  assert.ok(!('stdout' in audit.at(-1)!), 'command output is never written to the audit log');
});

test('runCommand denies non-interactive unapproved commands and records the denial', async () => {
  const c = ctx();
  await assert.rejects(runCommand({ ...c, command: 'node -e 1' }), (e: DevForgeError) => e.exitCode === 5);
  assert.equal(c.store.readAudit().at(-1)!.decision, 'deny');
});

test('runCommand does not leak secret env vars to children', async () => {
  const c = ctx((cfg) => (cfg.permissions.allowedCommands = ['node -e']));
  process.env.DEVFORGE_TEST_API_KEY = 'super-secret';
  try {
    const r = await runCommand({ ...c, command: `node -e "process.stdout.write(String(process.env.DEVFORGE_TEST_API_KEY))"` });
    assert.equal(r.stdout, 'undefined');
  } finally {
    delete process.env.DEVFORGE_TEST_API_KEY;
  }
});

test('runCommand enforces timeouts', async () => {
  const c = ctx((cfg) => {
    cfg.permissions.allowedCommands = ['node -e'];
    cfg.permissions.commandTimeoutSeconds = 1;
  });
  const r = await runCommand({ ...c, command: 'node -e "setTimeout(()=>{},10000)"' });
  assert.equal(r.timedOut, true);
});

test('dry run never executes', async () => {
  const c = ctx((cfg) => (cfg.permissions.allowedCommands = ['node -e']));
  const r = await runCommand({ ...c, command: 'node -e "require(\'fs\').writeFileSync(\'x\',\'1\')"', dryRun: true });
  assert.equal(r.exitCode, null);
  assert.match(r.approval, /dry-run/);
});
