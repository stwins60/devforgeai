import { createInterface } from 'node:readline';
import { DevForgeError, type ApprovalRequest } from '@devforge/core';

export interface GlobalOptions {
  json?: boolean;
  nonInteractive?: boolean;
  cwd?: string;
  profile?: string;
  provider?: string;
  model?: string;
  mode?: string;
  verbose?: boolean;
  dryRun?: boolean;
  color?: boolean;
}

const useColor = (): boolean => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const wrap = (open: number, close: number) => (s: string) => (useColor() ? `\x1b[${open}m${s}\x1b[${close}m` : s);
export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  blue: wrap(34, 39),
  magenta: wrap(35, 39),
  cyan: wrap(36, 39),
};

/** Interactive only when stdin and stdout are terminals and --non-interactive / CI are not set. */
export function isInteractive(o: GlobalOptions): boolean {
  return !o.nonInteractive && !o.json && Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY) && !process.env.CI;
}

/** Human-facing status lines go to stderr so stdout stays clean for answers / JSON. */
export function info(msg: string): void {
  process.stderr.write(msg + '\n');
}

export function printJson(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

export async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  try {
    return await new Promise<string>((res) => rl.question(question, res));
  } finally {
    rl.close();
  }
}

/** Multi-line answer: ends on an empty line (or EOF). */
export async function askMultiline(prompt: string): Promise<string> {
  info(prompt);
  info(c.dim('  (finish with an empty line)'));
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  const lines: string[] = [];
  rl.setPrompt('  > ');
  rl.prompt();
  return new Promise((res) => {
    rl.on('line', (line) => {
      if (line.trim() === '' && lines.length > 0) {
        rl.close();
        return;
      }
      if (line.trim() !== '') lines.push(line);
      rl.prompt();
    });
    rl.on('close', () => res(lines.join('\n')));
  });
}

/** Interactive approval for tool execution. High-risk operations require typing "yes". */
export function cliApprover(): (req: ApprovalRequest) => Promise<boolean> {
  return async (req) => {
    const riskColour = req.classification.risk === 'high' ? c.red : req.classification.risk === 'moderate' ? c.yellow : c.green;
    info('');
    info(c.bold('DevForge wants to run a command'));
    info(`  command : ${c.cyan(req.argv.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' '))}`);
    info(`  cwd     : ${req.cwd}`);
    info(`  risk    : ${riskColour(req.classification.risk)} — ${req.classification.reason}`);
    info(c.dim('  runs without a shell; secrets-looking env vars are removed; output capped at 1 MB'));
    if (req.classification.risk === 'high') {
      const a = await ask(`  Type ${c.bold('yes')} to approve this high-risk command: `);
      return a.trim() === 'yes';
    }
    const a = await ask('  Run it? [y/N] ');
    return /^y(es)?$/i.test(a.trim());
  };
}

export function parseLines(spec: string | undefined): { start: number; end: number } | undefined {
  if (!spec) return undefined;
  const m = /^(\d+)(?:-(\d+))?$/.exec(spec.trim());
  if (!m) throw new DevForgeError('usage', `Invalid --lines value "${spec}". Use e.g. 10-40.`);
  const start = Number(m[1]);
  return { start, end: m[2] ? Number(m[2]) : start };
}

export function parseLevel(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 6) throw new DevForgeError('usage', `Assistance level must be 0–6 (got "${v}").`);
  return n;
}
