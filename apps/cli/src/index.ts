#!/usr/bin/env node
import { Command, CommanderError } from 'commander';
import { DevForgeError, ExitCode, PROMPT_VERSION, activeProfile } from '@devforge/core';
import { registerAssistCommands, chatLoop } from './commands/assist.js';
import { registerLearnCommands } from './commands/learn.js';
import { registerProjectCommands } from './commands/project.js';
import { registerSessionCommands } from './commands/sessions.js';
import { registerToolCommands } from './commands/tools.js';
import { registerDashboardCommands } from './commands/dashboard.js';
import { registerAccountCommands } from './commands/account.js';
import { registerDataCommands } from './commands/data.js';
import { registerAssessCommands } from './commands/assess.js';
import { registerAgentCommands } from './commands/agent.js';
import { registerMcpCommands } from './commands/mcp.js';
import { registerDocCommands } from './commands/docs.js';
import { registerProfileCommands } from './commands/profile.js';
import { c, isInteractive, type GlobalOptions } from './ui.js';
import { CLI_VERSION } from './version.js';

const VERSION = CLI_VERSION;

const program = new Command();
program
  .name('devforge')
  .description('DevForge AI — Build faster. Learn continuously. Stay an engineer.')
  .version(VERSION, '-V, --version')
  .option('--json', 'machine-readable JSON output on stdout (implies --non-interactive)')
  .option('--non-interactive', 'never prompt; unapproved actions are denied')
  .option('-C, --cwd <dir>', 'repository directory (default: current directory)')
  .option('-P, --profile <name>', 'use this profile for this command (see `devforge profile`)')
  .option('--provider <id>', 'AI provider for this invocation')
  .option('--model <model>', 'model for this invocation')
  .option('-m, --mode <mode>', 'assistance mode for this invocation')
  .option('-v, --verbose', 'show policy reasoning, context selection and derivations')
  .option('--dry-run', 'show what would be sent or executed without doing it')
  .showHelpAfterError('(run `devforge --help` for usage)')
  .exitOverride()
  .hook('preAction', () => {
    // --profile applies to everything this process does, including code that reads DEVFORGE_PROFILE directly.
    const p = program.opts<GlobalOptions>().profile;
    if (p !== undefined) {
      process.env.DEVFORGE_PROFILE = p;
      activeProfile(); // validate now: unknown profile → clear error before any work
    }
  });

const opts = (): GlobalOptions => {
  const o = program.opts<GlobalOptions>();
  return { ...o, nonInteractive: o.nonInteractive || o.json };
};

registerProjectCommands(program, opts);
registerAssistCommands(program, opts);
registerLearnCommands(program, opts);
registerToolCommands(program, opts);
registerSessionCommands(program, opts);
registerDashboardCommands(program, opts);
registerAccountCommands(program, opts);
registerDataCommands(program, opts);
registerAssessCommands(program, opts);
registerAgentCommands(program, opts);
registerMcpCommands(program, opts, VERSION);
registerDocCommands(program, opts);
registerProfileCommands(program, opts);

program
  .command('version')
  .description('Print version information')
  .action(() => {
    const o = opts();
    const data = { version: VERSION, node: process.versions.node, promptVersion: PROMPT_VERSION };
    if (o.json) process.stdout.write(JSON.stringify(data) + '\n');
    else process.stdout.write(`devforge ${VERSION} (node ${data.node}, prompts ${PROMPT_VERSION})\n`);
  });

// Bare `devforge`: open chat in a terminal, otherwise show help.
program.action(async () => {
  const o = opts();
  if (isInteractive(o)) await chatLoop(o);
  else program.outputHelp();
});

function fail(err: unknown): never {
  const o = (() => {
    try {
      return opts();
    } catch {
      return {} as GlobalOptions;
    }
  })();
  let e: DevForgeError;
  if (err instanceof DevForgeError) e = err;
  else if (err instanceof CommanderError) {
    if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version' || err.code === 'commander.help') process.exit(0);
    e = new DevForgeError('usage', err.message.replace(/^error: /, ''));
  } else if (err instanceof RangeError) e = new DevForgeError('usage', err.message);
  else {
    e = new DevForgeError('internal', (err as Error)?.message ?? String(err));
    if (o.verbose && (err as Error)?.stack) process.stderr.write(`${(err as Error).stack}\n`);
  }
  if (o.json) process.stderr.write(JSON.stringify(e.toJSON()) + '\n');
  else if (!(err instanceof CommanderError)) {
    process.stderr.write(`${c.red('error:')} ${e.message}\n${e.hint ? c.dim(`  ${e.hint}\n`) : ''}`);
  }
  process.exit(e.exitCode);
}

// Exit on Ctrl+C unless a command installed its own handler (e.g. to cancel a streaming request).
process.on('SIGINT', () => {
  if (process.listenerCount('SIGINT') <= 1) process.exit(ExitCode.INTERRUPTED);
});
try {
  await program.parseAsync(process.argv);
} catch (err) {
  fail(err);
}
