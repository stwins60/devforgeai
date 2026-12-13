import { spawn } from 'node:child_process';
import type { ResolvedConfig } from '../config/schema.js';
import { DevForgeError } from '../errors.js';
import type { LocalStore } from '../storage/store.js';
import { classifyCommand, matchesAllowlist, parseCommand, type Classification } from './command.js';
import { planSpawn } from './spawn-plan.js';

export const MAX_OUTPUT_BYTES = 1024 * 1024;

export interface ApprovalRequest {
  argv: string[];
  cwd: string;
  classification: Classification;
}

/** Interactive approval hook supplied by the interface (CLI prompt, editor dialog…). */
export type Approver = (req: ApprovalRequest) => Promise<boolean>;

export interface ExecutionDecision {
  allowed: boolean;
  reason: string;
  classification: Classification;
}

export interface RunOptions {
  command: string;
  root: string;
  projectId: string;
  config: ResolvedConfig;
  store: LocalStore;
  /** Undefined → non-interactive: anything not pre-approved is denied. */
  approver?: Approver;
  dryRun?: boolean;
  onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void;
  signal?: AbortSignal;
}

export interface RunResult {
  argv: string[];
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
  durationMs: number;
  classification: Classification;
  approval: string;
}

/** Environment variables never passed to child processes. */
const SECRET_ENV = /(_KEY|_TOKEN|_SECRET|_PASSWORD|_PASSWD|_CREDENTIALS?)$|^AWS_|^AZURE_|^GOOGLE_APPLICATION_CREDENTIALS$|^GH_|^GITHUB_TOKEN$|^NPM_TOKEN$/i;

export function scrubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!SECRET_ENV.test(k)) out[k] = v;
  // A parent `node --test` sets this; inherited, it makes a child test run report to the parent
  // instead of printing its own results.
  delete out.NODE_TEST_CONTEXT;
  return out;
}

/**
 * Evaluate the decision chain without executing (also used for --dry-run and previews):
 * org deny-list → production guard → shell_execution=deny → high risk always needs interactive approval
 * → shell_execution=allow / allow-list → interactive approval → otherwise deny.
 */
export async function decide(argv: string[], opts: Omit<RunOptions, 'command'>): Promise<ExecutionDecision> {
  const classification = classifyCommand(argv);
  const { config } = opts;
  const deny = (reason: string): ExecutionDecision => ({ allowed: false, reason, classification });
  const allow = (reason: string): ExecutionDecision => ({ allowed: true, reason, classification });

  if (config.orgPolicy.denied_commands && matchesAllowlist(argv, config.orgPolicy.denied_commands)) return deny('org_policy_denied');
  if (classification.production && !config.security.allowProductionChanges) return deny('production_changes_disabled');
  if (config.permissions.shellExecution === 'deny') return deny('shell_execution_denied');

  const allowEntry = matchesAllowlist(argv, config.permissions.allowedCommands);
  if (classification.risk !== 'high') {
    if (config.permissions.shellExecution === 'allow') return allow('policy_allow');
    if (allowEntry) return allow(`allowlist:${allowEntry}`);
  }
  if (!opts.approver) return deny('non_interactive_unapproved');
  const ok = await opts.approver({ argv, cwd: opts.root, classification });
  return ok ? allow('interactive_approval') : deny('user_declined');
}

/** Run a command through the permission system. Never uses a shell. Always audited. */
export async function runCommand(opts: RunOptions): Promise<RunResult> {
  const argv = parseCommand(opts.command);
  const decision = await decide(argv, opts);
  const audit = (extra: { exitCode?: number | null; durationMs?: number } = {}) =>
    opts.store.audit({
      at: new Date().toISOString(),
      projectId: opts.projectId,
      tool: 'shell',
      argv,
      risk: decision.classification.risk,
      decision: decision.allowed ? 'allow' : 'deny',
      reason: opts.dryRun && decision.allowed ? `${decision.reason} (dry-run)` : decision.reason,
      ...extra,
    });

  if (!decision.allowed) {
    audit();
    const code = decision.reason.startsWith('production') || decision.reason.startsWith('org_') ? 'policy_blocked' : 'permission_denied';
    const hints: Record<string, string> = {
      non_interactive_unapproved: `Add it to permissions.allowed_commands in .devforge/config.yaml, or run interactively to approve it.`,
      production_changes_disabled: 'security.allow_production_changes is false for this project.',
      shell_execution_denied: 'permissions.shell_execution is "deny".',
      user_declined: 'You declined the command.',
      org_policy_denied: 'Your organisation policy denies this command.',
    };
    const hint =
      decision.reason === 'non_interactive_unapproved' && decision.classification.risk === 'high'
        ? `High-risk commands (${decision.classification.reason}) always need interactive approval; allow-listing does not apply.`
        : hints[decision.reason];
    throw new DevForgeError(code, `Command not executed: ${argv.join(' ')} (${decision.reason}).`, hint);
  }

  if (opts.dryRun) {
    audit();
    return {
      argv,
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: '',
      truncated: false,
      timedOut: false,
      durationMs: 0,
      classification: decision.classification,
      approval: `${decision.reason} (dry-run: not executed)`,
    };
  }

  const env = scrubEnv(process.env);
  let plan: ReturnType<typeof planSpawn>;
  try {
    plan = planSpawn(argv, { platform: process.platform, env, cwd: opts.root });
  } catch (err) {
    // Same outcome as a program that fails to start on POSIX: exit 127 with the reason on stderr.
    if (err instanceof DevForgeError && err.code === 'not_found') {
      const r: RunResult = { argv, exitCode: 127, signal: null, stdout: '', stderr: err.message, truncated: false, timedOut: false, durationMs: 0, classification: decision.classification, approval: decision.reason };
      audit({ exitCode: 127, durationMs: 0 });
      return r;
    }
    audit();
    throw err;
  }
  const started = Date.now();
  const timeoutMs = opts.config.permissions.commandTimeoutSeconds * 1000;
  const result = await new Promise<RunResult>((resolveRun) => {
    const child = spawn(plan.file, plan.args, {
      cwd: opts.root,
      env,
      shell: false,
      windowsVerbatimArguments: plan.windowsVerbatimArguments,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let truncated = false;
    let timedOut = false;
    const onData = (stream: 'stdout' | 'stderr') => (buf: Buffer) => {
      if (bytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const s = buf.toString('utf8').slice(0, MAX_OUTPUT_BYTES - bytes);
      bytes += Buffer.byteLength(s);
      if (stream === 'stdout') stdout += s;
      else stderr += s;
      opts.onOutput?.(s, stream);
    };
    child.stdout.on('data', onData('stdout'));
    child.stderr.on('data', onData('stderr'));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    }, timeoutMs);
    const onAbort = () => child.kill('SIGTERM');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (exitCode: number | null, sig: string | null, extraErr = '') => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolveRun({
        argv,
        exitCode,
        signal: sig,
        stdout,
        stderr: stderr + extraErr,
        truncated,
        timedOut,
        durationMs: Date.now() - started,
        classification: decision.classification,
        approval: decision.reason,
      });
    };
    child.on('error', (err) => finish(127, null, `\n${(err as Error).message}`));
    child.on('close', (code, sig) => finish(code, sig));
  });
  audit({ exitCode: result.exitCode, durationMs: result.durationMs });
  return result;
}
