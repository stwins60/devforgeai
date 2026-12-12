import { Command } from 'commander';
import { DevForgeError, detectValidationCommand, runCommand } from '@devforge/core';
import { makeEngine } from '../engine.js';
import { c, cliApprover, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

export function registerToolCommands(program: Command, opts: Opts): void {
  program
    .command('test [command...]')
    .description('Run a validation command through the permission system (default: detected test command)')
    .allowUnknownOption()
    .action(async (parts: string[]) => {
      const o = opts();
      const engine = makeEngine(o);
      const command = parts.length ? parts.join(' ') : detectValidationCommand(engine.workspace.root);
      if (!command) throw new DevForgeError('usage', 'No validation command detected.', 'Pass one explicitly: devforge test npm run lint');
      if (!o.json) info(c.dim(`$ ${command}`));
      const result = await runCommand({
        command,
        root: engine.workspace.root,
        projectId: engine.workspace.projectId,
        config: engine.config,
        store: engine.store,
        approver: isInteractive(o) ? cliApprover() : undefined,
        dryRun: o.dryRun,
        onOutput: o.json ? undefined : (s, stream) => (stream === 'stdout' ? process.stdout : process.stderr).write(s),
      });
      // Attach the evidence of execution to the last session so explanations can cite real results.
      const last = engine.lastSession();
      if (last && !o.dryRun) {
        last.events.push({ type: 'command.run', at: new Date().toISOString(), data: { argv: result.argv, exitCode: result.exitCode, durationMs: result.durationMs, timedOut: result.timedOut } });
        engine.store.saveSession(last);
      }
      const passed = result.exitCode === 0;
      if (o.json) {
        printJson({ ...result, passed, stdout: result.stdout.slice(-20000), stderr: result.stderr.slice(-20000) });
      } else if (o.dryRun) {
        info(c.dim(`dry run: would execute (${result.approval}); nothing was run.`));
      } else {
        const status = result.timedOut ? c.red('timed out') : passed ? c.green('passed') : c.red(`failed (exit ${result.exitCode ?? result.signal})`);
        info(`\n${status} ${c.dim(`in ${(result.durationMs / 1000).toFixed(1)}s · approval: ${result.approval}${result.truncated ? ' · output truncated at 1 MB' : ''}`)}`);
      }
      if (!o.dryRun && !passed) process.exitCode = 1;
    });
}
