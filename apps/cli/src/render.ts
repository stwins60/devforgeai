import { LEVEL_NAMES, type EngineEvent, type InteractionResult, type AssistanceLevel } from '@devforge/core';
import { c, info, type GlobalOptions } from './ui.js';
import { fenceKind, highlightCodeLine, highlightDiffLine, type FenceKind } from './highlight.js';

/**
 * Lightweight streaming renderer: colours fenced code and headings line-by-line without
 * buffering the whole answer. Falls back to plain text when colour is unavailable.
 */
export class StreamRenderer {
  private buf = '';
  private inFence = false;
  private fence: FenceKind = 'plain';
  private readonly colour = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb';

  write(text: string): void {
    this.buf += text;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) !== -1) {
      this.line(this.buf.slice(0, nl));
      this.buf = this.buf.slice(nl + 1);
    }
  }

  end(): void {
    if (this.buf) this.line(this.buf);
    this.buf = '';
    process.stdout.write('\n');
  }

  private line(l: string): void {
    const fenceMatch = /^\s{0,3}(```|~~~)(.*)$/.exec(l);
    if (fenceMatch) {
      this.inFence = !this.inFence;
      this.fence = this.inFence ? fenceKind(fenceMatch[2] ?? '') : 'plain';
      process.stdout.write(c.dim(l) + '\n');
      return;
    }
    if (this.inFence) {
      const out = !this.colour ? l : this.fence === 'diff' ? highlightDiffLine(l) : this.fence === 'code' ? highlightCodeLine(l) : c.cyan(l);
      process.stdout.write(out + '\n');
    }
    else if (/^#{1,6} /.test(l)) process.stdout.write(c.bold(l) + '\n');
    else if (/^> \[DevForge\]/.test(l)) process.stdout.write(c.yellow(l) + '\n');
    else process.stdout.write(l.replace(/`([^`]+)`/g, (_m, g: string) => c.cyan(g)) + '\n');
  }
}

/** Create an event handler for human or JSON output. */
export function eventHandler(o: GlobalOptions): { onEvent: (e: EngineEvent) => void; finish: () => void } {
  const renderer = new StreamRenderer();
  let started = false;
  return {
    onEvent: (e) => {
      if (o.json) return;
      switch (e.type) {
        case 'policy':
          info(c.dim(`mode ${c.bold(e.decision.mode)} · level ${e.decision.level} (${e.decision.levelName})${e.decision.clamped ? ' · clamped' : ''}`));
          if (o.verbose) for (const r of e.decision.reasons) info(c.dim(`  · ${r}`));
          break;
        case 'context': {
          const n = e.included.length;
          info(c.dim(`context: ${n} file${n === 1 ? '' : 's'} (~${e.totalTokens} tokens) → ${e.provider}/${e.model} · ${e.destination}`));
          if (o.verbose) for (const f of e.included) info(c.dim(`  + ${f.path} (~${f.tokens} tok${f.redactions ? `, ${f.redactions} secret(s) redacted` : ''})`));
          const red = e.included.reduce((a, f) => a + f.redactions, 0);
          if (red) info(c.yellow(`  ${red} secret-like value(s) were redacted before sending.`));
          for (const x of e.excluded) {
            if (x.reason === 'sensitive') info(c.yellow(`  - ${x.path} excluded (sensitive file — never sent)`));
            else if (o.verbose) info(c.dim(`  - ${x.path} excluded (${x.reason})`));
          }
          break;
        }
        case 'text':
          if (!started) {
            started = true;
            info('');
          }
          renderer.write(e.text);
          break;
        case 'notice':
          info(c.yellow(`! ${e.message}`));
          break;
        case 'blocked':
          info(c.yellow(e.message));
          break;
        case 'tool':
          info(c.dim(`  ${e.ok ? '→' : '✗'} ${e.summary}`));
          break;
      }
    },
    finish: () => {
      if (!o.json && started) renderer.end();
    },
  };
}

export function resultJson(r: InteractionResult): Record<string, unknown> {
  return {
    sessionId: r.session.id,
    mode: r.decision.mode,
    level: r.decision.level,
    levelName: LEVEL_NAMES[r.decision.level as AssistanceLevel],
    modelCalled: r.modelCalled,
    text: r.text,
    guard: r.guard,
    context: r.session.context,
    usage: r.session.usage,
    provider: r.session.provider,
    model: r.session.model,
  };
}

/** Post-answer footer: guard notices and an optional, dismissible verification nudge. */
export function footer(o: GlobalOptions, r: InteractionResult, offerVerify: boolean): void {
  if (o.json || !r.modelCalled) return;
  const bits: string[] = [];
  if (r.guard.withheldBlocks) bits.push(`${r.guard.withheldBlocks} code block(s) withheld at level ${r.decision.level}`);
  if (r.guard.truncatedBlocks) bits.push(`${r.guard.truncatedBlocks} block(s) truncated (partial implementation)`);
  info(c.dim(`session ${r.session.id} · ${r.session.usage.inputTokens}→${r.session.usage.outputTokens} tokens${bits.length ? ' · ' + bits.join(' · ') : ''}`));
  const next: string[] = [];
  if (r.decision.level < r.decision.maxLevel) next.push('`devforge hint` for more help');
  if (offerVerify) next.push('`devforge verify` to check your understanding');
  if (next.length) info(c.dim(`next: ${next.join(' · ')}`));
}
