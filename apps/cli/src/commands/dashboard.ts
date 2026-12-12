import { spawn } from 'node:child_process';
import { Command } from 'commander';
import { DevForgeError, LocalStore } from '@devforge/core';
import { startDashboard } from '@devforge/web';
import { c, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

/** Best-effort browser launch via argv (no shell). Failures are ignored: the URL is printed anyway. */
export function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* ignore */
  }
}

export function registerDashboardCommands(program: Command, opts: Opts): void {
  program
    .command('dashboard')
    .description('Open the local web dashboard (127.0.0.1 only, token-protected) for competency, sessions and usage')
    .option('-p, --port <n>', 'port to listen on (default: random free port)')
    .option('--no-open', 'do not open a browser')
    .action(async (cmd: { port?: string; open: boolean }) => {
      const o = opts();
      let port = 0;
      if (cmd.port !== undefined) {
        port = Number(cmd.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new DevForgeError('usage', `Invalid --port "${cmd.port}".`);
      }
      let handle;
      try {
        handle = await startDashboard({ port, store: new LocalStore(), cwd: o.cwd ?? process.cwd() });
      } catch (e) {
        throw new DevForgeError('usage', `Could not start the dashboard: ${(e as Error).message}`);
      }
      if (o.json) printJson({ url: handle.url });
      else {
        process.stdout.write(`${handle.url}\n`);
        info(c.dim('DevForge dashboard running on 127.0.0.1 — the #token part of the URL is the access key; do not share it. Ctrl+C to stop.'));
      }
      if (cmd.open && isInteractive(o)) openBrowser(handle.url);
      // Keep running until interrupted; close the server cleanly on SIGINT/SIGTERM.
      await new Promise<void>((resolve) => {
        const stop = () => {
          void handle.close().then(resolve);
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
    });
}
