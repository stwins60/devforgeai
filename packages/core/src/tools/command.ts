import { DevForgeError } from '../errors.js';

export type Risk = 'low' | 'moderate' | 'high';

/** Characters that would require a shell. We never use a shell, so we refuse them outright. */
const SHELL_META = /[;&|`$<>(){}\n\r\\*?!~]/;

/** Tokenise a command line into argv. Supports simple single/double quotes. No expansion of any kind. */
export function parseCommand(input: string): string[] {
  const argv: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let had = false;
  for (const ch of input.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      had = true;
      continue;
    }
    if (/[\n\r]/.test(ch) || (SHELL_META.test(ch) && !/\s/.test(ch))) {
      throw new DevForgeError(
        'permission_denied',
        `Shell metacharacter "${ch === '\n' ? '\\n' : ch}" is not allowed. DevForge runs commands without a shell.`,
        'Run a single program with plain arguments, or wrap the logic in a script and allow-list that script.',
      );
    }
    if (/\s/.test(ch)) {
      if (cur || had) argv.push(cur);
      cur = '';
      had = false;
      continue;
    }
    cur += ch;
  }
  if (quote) throw new DevForgeError('usage', 'Unterminated quote in command.');
  if (cur || had) argv.push(cur);
  if (argv.length === 0) throw new DevForgeError('usage', 'Empty command.');
  return argv;
}

interface Rule {
  risk: Risk;
  production?: boolean;
  test: (argv: string[]) => boolean;
  why: string;
}

/** Program name without directory or Windows executable suffix, so `/usr/bin/curl` and `curl.EXE` both classify as `curl`. */
const first = (argv: string[]): string =>
  (argv[0] ?? '')
    .replace(/^.*[\\/]/, '')
    .toLowerCase()
    .replace(/\.(exe|com|cmd|bat|ps1)$/, '');
const sub = (argv: string[], i = 1): string => (argv[i] ?? '').toLowerCase();
const has = (argv: string[], ...flags: string[]): boolean => argv.some((a) => flags.includes(a));

const RULES: Rule[] = [
  // ---- high risk (checked first)
  { risk: 'high', test: (a) => ['sudo', 'su', 'doas', 'pkexec', 'runas', 'gsudo'].includes(first(a)), why: 'privilege escalation' },
  { risk: 'high', test: (a) => ['rm', 'rmdir', 'shred', 'dd', 'mkfs', 'chmod', 'chown', 'chgrp', 'mv', 'del', 'erase', 'rd', 'move', 'format', 'icacls', 'takeown', 'attrib', 'cacls', 'robocopy', 'reg', 'diskpart', 'cipher'].includes(first(a)), why: 'deletes/moves files or changes permissions' },
  { risk: 'high', test: (a) => ['curl', 'wget', 'nc', 'ncat', 'scp', 'ssh', 'rsync', 'ftp', 'sftp', 'tftp', 'certutil', 'bitsadmin'].includes(first(a)), why: 'network transfer' },
  { risk: 'high', test: (a) => ['sh', 'bash', 'zsh', 'fish', 'pwsh', 'powershell', 'cmd', 'eval', 'xargs', 'env', 'wsl', 'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32', 'start', 'schtasks'].includes(first(a)), why: 'arbitrary command interpreter' },
  { risk: 'high', test: (a) => first(a) === 'git' && ['push', 'reset', 'rebase', 'clean', 'filter-branch', 'filter-repo', 'gc', 'prune', 'update-ref', 'reflog'].includes(sub(a)), why: 'rewrites or publishes git history' },
  { risk: 'high', test: (a) => first(a) === 'git' && sub(a) === 'branch' && has(a, '-d', '-D', '--delete'), why: 'deletes a branch' },
  { risk: 'high', test: (a) => first(a) === 'git' && sub(a) === 'checkout' && has(a, '--', '.', '-f', '--force'), why: 'may discard uncommitted changes' },
  { risk: 'high', production: true, test: (a) => ['terraform', 'tofu', 'terragrunt'].includes(first(a)) && ['apply', 'destroy', 'import', 'state', 'taint', 'untaint', 'force-unlock'].includes(sub(a)), why: 'changes real infrastructure or state' },
  { risk: 'high', production: true, test: (a) => first(a) === 'kubectl' && ['apply', 'delete', 'scale', 'patch', 'edit', 'replace', 'drain', 'cordon', 'rollout', 'exec', 'create', 'set', 'label', 'annotate'].includes(sub(a)), why: 'modifies Kubernetes resources' },
  { risk: 'high', production: true, test: (a) => first(a) === 'helm' && ['install', 'upgrade', 'uninstall', 'rollback', 'delete'].includes(sub(a)), why: 'modifies Kubernetes releases' },
  { risk: 'high', production: true, test: (a) => ['aws', 'gcloud', 'az'].includes(first(a)) && !a.some((x) => /^(describe|list|get)/.test(x)), why: 'cloud provider mutation' },
  { risk: 'high', production: true, test: (a) => first(a) === 'docker' && ['push', 'rm', 'rmi', 'system', 'volume', 'network'].includes(sub(a)), why: 'publishes or deletes container resources' },
  { risk: 'high', test: (a) => ['npm', 'pnpm', 'yarn'].includes(first(a)) && ['publish', 'unpublish', 'deprecate', 'owner', 'token', 'login', 'adduser'].includes(sub(a)), why: 'publishes packages or changes registry credentials' },
  // ---- low risk: read-only inspection
  { risk: 'low', test: (a) => first(a) === 'git' && ['status', 'diff', 'log', 'show', 'blame', 'ls-files', 'rev-parse', 'remote'].includes(sub(a)) && !has(a, 'add', 'remove', 'set-url', 'rename'), why: 'read-only git inspection' },
  { risk: 'low', test: (a) => ['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'pwd', 'echo', 'which', 'file', 'stat', 'tree', 'dir', 'type', 'where', 'findstr'].includes(first(a)), why: 'read-only inspection' },
  { risk: 'low', test: (a) => first(a) === 'terraform' && ['validate', 'fmt', 'version', 'providers', 'show', 'output'].includes(sub(a)) && !(sub(a) === 'fmt' && !has(a, '-check')), why: 'read-only terraform check' },
  { risk: 'low', test: (a) => first(a) === 'kubectl' && ['get', 'describe', 'logs', 'top', 'version', 'explain', 'api-resources'].includes(sub(a)), why: 'read-only Kubernetes inspection' },
];

export interface Classification {
  risk: Risk;
  reason: string;
  /** Would modify real infrastructure (blocked unless security.allow_production_changes). */
  production: boolean;
}

/** Classify by explicit rules; anything unrecognised (tests, builds, scripts) defaults to moderate. */
export function classifyCommand(argv: string[]): Classification {
  for (const r of RULES) {
    if (r.test(argv)) return { risk: r.risk, reason: r.why, production: Boolean(r.production) };
  }
  return { risk: 'moderate', reason: 'executes project code (tests/builds/scripts)', production: false };
}

/** argv-prefix match: "npm test" allows `npm test` and `npm test -- --watch=false`, not `npm testx`. */
export function matchesAllowlist(argv: string[], allowed: readonly string[]): string | undefined {
  for (const entry of allowed) {
    let prefix: string[];
    try {
      prefix = parseCommand(entry);
    } catch {
      continue;
    }
    if (prefix.length <= argv.length && prefix.every((p, i) => p === argv[i])) return entry;
  }
  return undefined;
}
