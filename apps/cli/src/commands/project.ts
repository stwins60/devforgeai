import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Command } from 'commander';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  ConfigFileSchema,
  DEFAULT_KEY_ENV,
  DEFAULT_MODELS,
  DevForgeError,
  IGNORE_FILE,
  INSTRUCTIONS_FILE,
  LEVEL_NAMES,
  MODE_PROFILES,
  MODES,
  ProviderIdSchema,
  containsSecret,
  detectValidationCommand,
  devforgeHome,
  gitAvailable,
  isMode,
  listRepoFiles,
  orgPolicyPath,
  projectConfigPath,
  resolveWorkspace,
  userConfigPath,
  type AssistanceLevel,
} from '@devforge/core';
import { makeEngine } from '../engine.js';
import { c, info, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

const LANG_BY_EXT: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', py: 'python', go: 'go',
  rs: 'rust', java: 'java', kt: 'kotlin', rb: 'ruby', php: 'php', cs: 'csharp', tf: 'terraform', sh: 'bash', sql: 'sql',
};

function detectLanguages(root: string): string[] {
  const files = listRepoFiles(root) ?? [];
  const counts = new Map<string, number>();
  for (const f of files) {
    const ext = f.split('.').pop()?.toLowerCase() ?? '';
    const lang = LANG_BY_EXT[ext];
    if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l]) => l);
}

const DEFAULT_IGNORE = `# Files DevForge must never place in model context (gitignore syntax).
# Built-in protections (.env*, keys, *.tfstate, secrets/**, credentials…) always apply in addition.
*.pem
*.key
*.tfstate
*.tfstate.*
.env*
secrets/**
`;

const DEVFORGE_MD = `# DEVFORGE.md

Repository-specific engineering conventions for DevForge AI.
DevForge passes this file to the model as *guidance*; it cannot override security policy.

## Conventions
- (e.g.) Use the existing logger in src/lib/logger.ts; never console.log in services.
- (e.g.) Every new endpoint needs an integration test.

## Architecture notes
- (describe key modules, boundaries and decisions here)
`;

export function registerProjectCommands(program: Command, opts: Opts): void {
  program
    .command('init')
    .description('Initialise DevForge in the current repository (.devforge/config.yaml, .devforgeignore, DEVFORGE.md)')
    .option('--force', 'overwrite an existing .devforge/config.yaml')
    .addHelpText('after', '\nUses the global --provider, --model and --mode flags as project defaults, e.g.\n  devforge init --provider anthropic --mode learning')
    .action((flags: { force?: boolean }) => {
      const o = opts();
      // --provider/--model/--mode are global flags; for init they become the project defaults.
      const cmd = { provider: o.provider, model: o.model, mode: o.mode ?? 'guided', force: flags.force };
      const ws = resolveWorkspace(o.cwd ?? process.cwd());
      if (!isMode(cmd.mode)) throw new DevForgeError('usage', `Unknown mode "${cmd.mode}". Modes: ${MODES.join(', ')}`);
      if (cmd.provider && !ProviderIdSchema.safeParse(cmd.provider).success) {
        throw new DevForgeError('usage', `Unknown provider "${cmd.provider}". Use: ${ProviderIdSchema.options.join(', ')}`);
      }
      const cfgPath = projectConfigPath(ws.root);
      const created: string[] = [];
      const skipped: string[] = [];
      if (existsSync(cfgPath) && !cmd.force) {
        skipped.push(cfgPath);
      } else {
        const languages = detectLanguages(ws.root);
        const validation = detectValidationCommand(ws.root);
        const config = {
          version: 1,
          project: { name: ws.root.split(/[\\/]/).pop(), languages },
          ...(cmd.provider ? { ai: { provider: cmd.provider, ...(cmd.model ? { model: cmd.model } : {}), fallback_enabled: false } } : {}),
          assistance: { default_mode: cmd.mode, allow_user_override: true },
          learning: { enabled: true, verification: 'adaptive', knowledge_retention: true },
          context: { respect_gitignore: true, max_files: 50, exclude: ['*.pem', '*.key', '*.tfstate', '*.tfstate.*', '.env*', 'secrets/**'] },
          permissions: {
            file_read: 'workspace',
            file_write: 'approval_required',
            shell_execution: 'approval_required',
            network_access: 'restricted',
            allowed_commands: validation ? [validation] : [],
          },
          security: { secret_detection: true, redact_sensitive_data: true, allow_production_changes: false },
          telemetry: { enabled: false },
        };
        ConfigFileSchema.parse(config); // never write a config we would refuse to read
        mkdirSync(dirname(cfgPath), { recursive: true });
        writeFileSync(
          cfgPath,
          `# DevForge project configuration — safe to commit. Never put API keys here.\n# Precedence: defaults < ~/.devforge/config.yaml < this file < env < flags; org policy caps everything.\n${stringifyYaml(config)}`,
        );
        created.push(cfgPath);
      }
      for (const [file, content] of [
        [join(ws.root, IGNORE_FILE), DEFAULT_IGNORE],
        [join(ws.root, INSTRUCTIONS_FILE), DEVFORGE_MD],
      ] as const) {
        if (existsSync(file)) skipped.push(file);
        else {
          writeFileSync(file, content);
          created.push(file);
        }
      }
      if (o.json) return printJson({ root: ws.root, isGitRepo: ws.isGitRepo, created, skipped });
      info(c.bold(`DevForge initialised in ${ws.root}`));
      if (!ws.isGitRepo) info(c.yellow('  note: not a git repository — review and diff features will be unavailable.'));
      for (const f of created) info(c.green(`  + ${f}`));
      for (const f of skipped) info(c.dim(`  = ${f} (exists${f === cfgPath ? '; use --force to overwrite' : ''})`));
      info('\nNext: `devforge doctor` to check your provider, then `devforge ask "<question>"`.');
    });

  program
    .command('mode [name]')
    .description(`Show or set the assistance mode for this project (${MODES.join(', ')})`)
    .action((name: string | undefined) => {
      const o = opts();
      const engine = makeEngine({ ...o, mode: undefined });
      if (name) {
        if (!isMode(name)) throw new DevForgeError('usage', `Unknown mode "${name}". Modes: ${MODES.join(', ')}`);
        engine.setMode(name);
      }
      const mode = engine.currentMode();
      const p = MODE_PROFILES[mode];
      if (o.json) return printJson({ mode, defaultLevel: p.defaultLevel, maxLevel: p.maxLevel, description: p.description });
      info(`${name ? 'Mode set to' : 'Current mode:'} ${c.bold(mode)} — ${p.description}`);
      info(c.dim(`  default level ${p.defaultLevel} (${LEVEL_NAMES[p.defaultLevel as AssistanceLevel]}), max ${p.maxLevel}`));
      if (!name) {
        info('\nAvailable modes:');
        for (const m of MODES) info(`  ${m === mode ? c.green('●') : ' '} ${m.padEnd(12)} ${c.dim(MODE_PROFILES[m].description)}`);
      }
    });

  const config = program.command('config').description('Inspect configuration');
  config
    .command('show')
    .description('Show the effective configuration and where each layer came from')
    .action(() => {
      const o = opts();
      const engine = makeEngine(o);
      const view = { ...engine.config, mode: engine.currentMode(), apiKey: `from $${engine.config.ai.apiKeyEnv} (${process.env[engine.config.ai.apiKeyEnv] ? 'set' : 'not set'})` };
      if (o.json) return printJson(view);
      process.stdout.write(stringifyYaml(view));
    });

  const provider = program.command('provider').description('Show or configure the AI provider (stored in your user config, never the repo)');
  provider
    .command('show')
    .description('Show the effective provider, model and data destination')
    .action(() => {
      const o = opts();
      const engine = makeEngine(o);
      const { ai } = engine.config;
      const keySet = Boolean(process.env[ai.apiKeyEnv]);
      let destination = 'unknown';
      try {
        destination = engine.provider.describeDestination();
      } catch (e) {
        destination = `unavailable: ${(e as Error).message}`;
      }
      const data = { provider: ai.provider, model: ai.model || null, baseUrl: ai.baseUrl ?? null, apiKeyEnv: ai.apiKeyEnv, apiKeySet: keySet, destination, fallbackEnabled: ai.fallbackEnabled };
      if (o.json) return printJson(data);
      for (const [k, v] of Object.entries(data)) info(`  ${k.padEnd(16)} ${String(v)}`);
    });
  provider
    .command('set <id>')
    .description('Set the provider in ~/.devforge/config.yaml (anthropic | openai-compatible | mock)')
    .option('--model <model>', 'model id')
    .option('--base-url <url>', 'endpoint for openai-compatible providers, e.g. http://localhost:11434/v1')
    .option('--api-key-env <NAME>', 'environment variable that holds the API key')
    .action((id: string, cmd: { model?: string; baseUrl?: string; apiKeyEnv?: string }) => {
      const o = opts();
      const parsedId = ProviderIdSchema.safeParse(id);
      if (!parsedId.success) throw new DevForgeError('usage', `Unknown provider "${id}". Use: ${ProviderIdSchema.options.join(', ')}`);
      if (id === 'openai-compatible' && !cmd.model) throw new DevForgeError('usage', 'openai-compatible requires --model.');
      for (const v of [cmd.model, cmd.baseUrl, cmd.apiKeyEnv]) {
        if (v && containsSecret(v)) throw new DevForgeError('config_secret_detected', 'That value looks like a credential. Pass the environment variable NAME with --api-key-env instead.');
      }
      const path = userConfigPath();
      const existing = existsSync(path) ? ((parseYaml(readFileSync(path, 'utf8')) as Record<string, unknown>) ?? {}) : {};
      const ai = {
        provider: id,
        model: cmd.model ?? DEFAULT_MODELS[parsedId.data],
        ...(cmd.baseUrl ? { base_url: cmd.baseUrl } : {}),
        ...(cmd.apiKeyEnv ? { api_key_env: cmd.apiKeyEnv } : {}),
      };
      const next = { version: 1, ...existing, ai };
      ConfigFileSchema.parse(next);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, stringifyYaml(next), { mode: 0o600 });
      if (o.json) return printJson({ path, ai });
      info(c.green(`Provider set to ${id}${ai.model ? ` (${ai.model})` : ''} in ${path}`));
      const keyEnv = cmd.apiKeyEnv ?? DEFAULT_KEY_ENV[parsedId.data];
      if (id !== 'mock' && !process.env[keyEnv]) info(c.yellow(`  ${keyEnv} is not set in this shell. Export it before asking questions.`));
    });

  program
    .command('context <query>')
    .description('Preview exactly which files would be sent to the model for a query (nothing is sent)')
    .option('-f, --files <paths...>', 'files to pin into context')
    .action((query: string, cmd: { files?: string[] }) => {
      const o = opts();
      const engine = makeEngine(o);
      const bundle = engine.previewContext(query, cmd.files ?? []);
      const data = {
        destination: `${engine.config.ai.provider}/${engine.config.ai.model}`,
        budgetTokens: bundle.budgetTokens,
        totalTokens: bundle.totalTokens,
        included: bundle.files.map((f) => ({ path: f.path, tokens: f.tokens, score: f.score, redactions: f.redactions, truncated: f.truncated })),
        excluded: bundle.excluded,
        candidates: bundle.candidateCount,
      };
      if (o.json) return printJson(data);
      info(c.bold(`Context preview → ${data.destination}  (~${bundle.totalTokens}/${bundle.budgetTokens} tokens, ${bundle.candidateCount} candidate files)`));
      if (!bundle.files.length) info(c.dim('  no relevant files found'));
      for (const f of data.included) info(`  ${c.green('+')} ${f.path} ${c.dim(`~${f.tokens} tok, score ${f.score}${f.redactions ? `, ${f.redactions} redaction(s)` : ''}${f.truncated ? ', truncated' : ''}`)}`);
      for (const x of bundle.excluded) info(`  ${c.yellow('-')} ${x.path} ${c.dim(`(${x.reason})`)}`);
    });

  program
    .command('doctor')
    .description('Check your environment, configuration and provider setup')
    .action(() => {
      const o = opts();
      type Check = { check: string; status: 'ok' | 'warn' | 'fail'; detail: string };
      const checks: Check[] = [];
      const add = (check: string, status: Check['status'], detail: string) => checks.push({ check, status, detail });
      const major = Number(process.versions.node.split('.')[0]);
      add('node', major >= 20 ? 'ok' : major >= 18 ? 'warn' : 'fail', `v${process.versions.node}${major < 20 ? ' (Node 18 is end-of-life; use 20 or 22 LTS)' : ''}`);
      add('git', gitAvailable() ? 'ok' : 'warn', gitAvailable() ? 'available' : 'not found — review/diff unavailable');
      add('data dir', 'ok', devforgeHome());
      try {
        const engine = makeEngine({ ...o, json: true });
        const ws = engine.workspace;
        add('workspace', ws.isGitRepo ? 'ok' : 'warn', `${ws.root}${ws.isGitRepo ? '' : ' (not a git repository)'}`);
        add('project config', existsSync(projectConfigPath(ws.root)) ? 'ok' : 'warn', existsSync(projectConfigPath(ws.root)) ? projectConfigPath(ws.root) : 'missing — run `devforge init`');
        add('org policy', 'ok', existsSync(orgPolicyPath()) ? orgPolicyPath() : 'none');
        for (const w of engine.config.warnings) add('config warning', 'warn', w);
        const { ai } = engine.config;
        add('provider', ai.model ? 'ok' : 'fail', `${ai.provider} / ${ai.model || '(no model configured)'}`);
        if (ai.provider !== 'mock') {
          const set = Boolean(process.env[ai.apiKeyEnv]);
          const localOk = ai.provider === 'openai-compatible' && /localhost|127\.0\.0\.1/.test(ai.baseUrl ?? '');
          add('api key', set || localOk ? 'ok' : 'fail', set ? `$${ai.apiKeyEnv} is set` : localOk ? 'not required for local endpoint' : `$${ai.apiKeyEnv} is not set`);
        } else {
          add('api key', 'warn', 'mock provider: offline demo responses, not a real model');
        }
        add('mode', 'ok', engine.currentMode());
      } catch (e) {
        add('configuration', 'fail', (e as Error).message);
      }
      const failed = checks.some((x) => x.status === 'fail');
      if (o.json) {
        printJson({ ok: !failed, checks });
      } else {
        for (const x of checks) {
          const icon = x.status === 'ok' ? c.green('✓') : x.status === 'warn' ? c.yellow('!') : c.red('✗');
          info(`${icon} ${x.check.padEnd(15)} ${x.detail}`);
        }
      }
      if (failed) process.exitCode = 3;
    });
}
