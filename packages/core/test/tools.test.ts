import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCommand, matchesAllowlist, parseCommand } from '../src/tools/command.js';
import { decide, runCommand, scrubEnv } from '../src/tools/executor.js';
import { planSpawn, resolveWindowsProgram } from '../src/tools/spawn-plan.js';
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

test('risk classification sees through Windows executable suffixes and covers Windows commands', () => {
  for (const cmd of ['curl.exe', 'CURL.EXE', 'powershell.exe', 'cmd.exe', 'rm.exe', 'del', 'rd', 'robocopy', 'certutil', 'reg', 'runas', 'wsl', 'mshta']) {
    assert.equal(classifyCommand([cmd, 'x']).risk, 'high', cmd);
  }
  assert.equal(classifyCommand(['git.exe', 'push']).risk, 'high');
  assert.equal(classifyCommand(['npm.cmd', 'publish']).risk, 'high');
  assert.equal(classifyCommand(['npm.cmd', 'test']).risk, 'moderate');
  assert.equal(classifyCommand(['findstr', 'TODO', 'a.ts']).risk, 'low');
});

test('planSpawn: POSIX runs argv directly', () => {
  assert.deepEqual(planSpawn(['npm', 'test'], { platform: 'linux', env: {}, cwd: '/r' }), { file: 'npm', args: ['test'], windowsVerbatimArguments: false });
});

test('planSpawn: Windows resolves on PATH only, wraps batch files in cmd.exe and refuses cmd metacharacters', () => {
  const files = new Set(['C:\\node\\npm.cmd', 'C:\\node\\node.exe', 'C:\\repo\\npm.cmd', 'C:\\repo\\tools\\run.exe']);
  const opts = { platform: 'win32' as const, env: { Path: 'C:\\node;relative\\dir', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\system32\\cmd.exe' }, cwd: 'C:\\repo', isFile: (p: string) => files.has(p) };
  // PATH lookup is case-insensitive (Path) and never falls back to the repo directory, which holds a planted npm.cmd.
  assert.equal(resolveWindowsProgram('npm', opts), 'C:\\node\\npm.cmd');
  assert.equal(resolveWindowsProgram('npm', { ...opts, env: { ...opts.env, Path: '' } }), undefined);
  assert.equal(resolveWindowsProgram('./tools/run', opts), 'C:\\repo\\tools\\run.exe', 'explicit relative paths resolve against cwd');

  assert.deepEqual(planSpawn(['node', '-e', '1'], opts), { file: 'C:\\node\\node.exe', args: ['-e', '1'], windowsVerbatimArguments: false });
  const npm = planSpawn(['npm', 'test', '--', '--grep=login flow'], opts);
  assert.equal(npm.file, 'C:\\Windows\\system32\\cmd.exe');
  assert.deepEqual(npm.args, ['/d', '/v:off', '/s', '/c', '""C:\\node\\npm.cmd" "test" "--" "--grep=login flow""']);
  assert.equal(npm.windowsVerbatimArguments, true);

  for (const bad of ['a&calc', '%PATH%', '!x!', 'a"b', 'a^b', 'a|b', '(x)', 'a>b']) {
    assert.throws(() => planSpawn(['npm', 'test', bad], opts), (e: DevForgeError) => e.code === 'permission_denied', bad);
  }
  assert.throws(() => planSpawn(['nope'], opts), (e: DevForgeError) => e.code === 'not_found');
});

test('runCommand starts npm on every platform (a .cmd shim on Windows)', async () => {
  const c = ctx((cfg) => (cfg.permissions.allowedCommands = ['npm --version']));
  const r = await runCommand({ ...c, command: 'npm --version' });
  assert.equal(r.exitCode, 0, r.stderr);
  assert.match(r.stdout.trim(), /^\d+\.\d+\.\d+/);
});
