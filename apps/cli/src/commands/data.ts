import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command } from 'commander';
import { DevForgeError, LocalStore } from '@devforge/core';
import { makeEngine } from '../engine.js';
import { ask, c, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

function days(v: string | undefined, flag: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 36500) throw new DevForgeError('usage', `${flag} must be a whole number of days (got "${v}").`);
  return n;
}

export function registerDataCommands(program: Command, opts: Opts): void {
  const data = program.command('data').description('Export or delete the data DevForge keeps on this machine');

  data
    .command('export')
    .description('Export all local sessions, evidence, audit log and state as JSON (no credentials, no config)')
    .option('-o, --out <file>', 'write to a file (created with mode 0600) instead of stdout')
    .action((cmd: { out?: string }) => {
      const o = opts();
      const store = new LocalStore();
      const dump = store.exportAll();
      const text = JSON.stringify(dump, null, 2) + '\n';
      if (cmd.out) {
        const path = resolve(o.cwd ?? process.cwd(), cmd.out);
        writeFileSync(path, text, { mode: 0o600, flag: 'wx' });
        const sessions = dump.projects.reduce((a, p) => a + p.sessions.length, 0);
        const evidence = dump.projects.reduce((a, p) => a + p.evidence.length, 0);
        if (o.json) return printJson({ path, projects: dump.projects.length, sessions, evidence, audit: dump.audit.length });
        info(`Exported ${dump.projects.length} project(s), ${sessions} session(s), ${evidence} evidence record(s) and ${dump.audit.length} audit record(s) to ${path}`);
      } else process.stdout.write(text);
    });

  data
    .command('purge')
    .description('Delete local history: sessions older than N days, this project, or everything')
    .option('--older-than <days>', 'delete sessions created more than <days> days ago (all projects unless --project)')
    .option('--project', "limit to this repository; without --older-than deletes its sessions and evidence")
    .option('--all', 'delete all projects, sessions, evidence, checkpoints, the audit log and state (keeps config and login)')
    .option('--confirm', 'required with --non-interactive / --json')
    .action(async (cmd: { olderThan?: string; project?: boolean; all?: boolean; confirm?: boolean }) => {
      const o = opts();
      const older = days(cmd.olderThan, '--older-than');
      const picked = [older !== undefined, Boolean(cmd.all), Boolean(cmd.project) && older === undefined].filter(Boolean).length;
      if (picked !== 1 || (cmd.all && cmd.project)) {
        throw new DevForgeError('usage', 'Choose one of: --older-than <days> [--project], --project, or --all.');
      }
      const what = cmd.all
        ? 'ALL local DevForge history (sessions, evidence, checkpoints, audit log, state)'
        : older !== undefined
          ? `sessions older than ${older} day(s)${cmd.project ? ' in this repository' : ' in all projects'}`
          : 'all sessions and competency evidence for this repository';
      if (!cmd.confirm) {
        if (!isInteractive(o)) throw new DevForgeError('permission_denied', `Refusing to delete ${what} without --confirm.`);
        const a = await ask(`Delete ${what}? This cannot be undone. Type ${c.bold('purge')} to confirm: `);
        if (a.trim() !== 'purge') throw new DevForgeError('permission_denied', 'Nothing deleted.');
      }
      if (cmd.all) {
        new LocalStore().purgeAll();
        if (o.json) return printJson({ purged: 'all' });
        return info('Deleted all local DevForge history. Config and login were kept.');
      }
      const engine = makeEngine(o);
      if (older !== undefined) {
        const n = engine.store.pruneSessions(new Date(Date.now() - older * 86_400_000), cmd.project ? engine.workspace.projectId : undefined);
        if (o.json) return printJson({ purged: 'sessions', deleted: n });
        return info(`Deleted ${n} session(s).`);
      }
      engine.store.purgeProject(engine.workspace.projectId);
      if (o.json) return printJson({ purged: 'project', projectId: engine.workspace.projectId });
      info(`Deleted all sessions and evidence for ${engine.workspace.root}.`);
    });
}
