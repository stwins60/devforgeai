import { Command } from 'commander';
import { DevForgeError, type Session } from '@devforge/core';
import { makeEngine } from '../engine.js';
import { c, info, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

function summary(s: Session) {
  return { id: s.id, kind: s.kind, mode: s.policy.mode, level: s.policy.level, createdAt: s.createdAt, title: s.title, turns: s.messages.length, skills: s.skills };
}

function printList(sessions: Session[], limit: number): void {
  if (!sessions.length) return info('No sessions yet for this project.');
  for (const s of sessions.slice(0, limit)) {
    info(`${c.cyan(s.id)}  ${s.createdAt.slice(0, 16).replace('T', ' ')}  ${s.kind.padEnd(7)} ${c.dim(`${s.policy.mode}/L${s.policy.level}`.padEnd(15))} ${s.title}`);
  }
}

export function registerSessionCommands(program: Command, opts: Opts): void {
  program
    .command('history')
    .description('List recent sessions for this project')
    .option('-n, --limit <n>', 'number of sessions', '20')
    .action((cmd: { limit: string }) => {
      const o = opts();
      const engine = makeEngine(o);
      const sessions = engine.store.listSessions(engine.workspace.projectId);
      if (o.json) return printJson(sessions.slice(0, Number(cmd.limit)).map(summary));
      printList(sessions, Number(cmd.limit) || 20);
    });

  const session = program.command('session').description('Inspect or delete stored sessions');
  session
    .command('list')
    .description('List sessions')
    .action(() => {
      const o = opts();
      const engine = makeEngine(o);
      const sessions = engine.store.listSessions(engine.workspace.projectId);
      if (o.json) return printJson(sessions.map(summary));
      printList(sessions, 1000);
    });
  session
    .command('show <id>')
    .description('Show a session transcript, context and policy decisions')
    .action((id: string) => {
      const o = opts();
      const engine = makeEngine(o);
      const s = engine.store.getSession(engine.workspace.projectId, id);
      if (!s) throw new DevForgeError('not_found', `Session ${id} not found.`);
      if (o.json) return printJson(s);
      info(c.bold(`${s.id} · ${s.kind} · ${s.policy.mode}/L${s.policy.level} · ${s.provider}/${s.model} · ${s.createdAt}`));
      info(c.dim(`policy: ${s.policy.reasons.join('; ')}`));
      if (s.context.included.length) info(c.dim(`context: ${s.context.included.map((f) => f.path).join(', ')}`));
      if (s.context.excluded.length) info(c.dim(`excluded: ${s.context.excluded.map((f) => `${f.path} (${f.reason})`).join(', ')}`));
      for (const m of s.messages) {
        info('');
        info(m.role === 'user' ? c.magenta('you ›') : c.blue('devforge ›'));
        process.stdout.write(m.content.trimEnd() + '\n');
      }
      if (s.events.length) {
        info('');
        for (const e of s.events) info(c.dim(`event ${e.type} ${e.data ? JSON.stringify(e.data) : ''}`));
      }
    });
  session
    .command('delete <id>')
    .description('Permanently delete a stored session')
    .action((id: string) => {
      const o = opts();
      const engine = makeEngine(o);
      const ok = engine.store.deleteSession(engine.workspace.projectId, id);
      if (!ok) throw new DevForgeError('not_found', `Session ${id} not found.`);
      if (o.json) return printJson({ deleted: id });
      info(`Deleted ${id}.`);
    });
}
