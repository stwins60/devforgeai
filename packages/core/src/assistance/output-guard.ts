import { LEVEL_NAMES, type AssistanceLevel } from './modes.js';

/**
 * Streaming output guard: enforces the assistance level on model output independently of the prompt.
 *
 *  level ≤ 3  → fenced code blocks are withheld (only `text` / `mermaid` fences pass)
 *  level 4    → only pseudocode-style fences pass (`pseudocode`, `text`, `mermaid`, `plaintext`)
 *  level 5    → code passes, but each block is truncated after PARTIAL_MAX_LINES lines
 *  level 6    → everything passes
 *
 * Limitation (documented): code written outside fences cannot be reliably detected.
 */
export const PARTIAL_MAX_LINES = 40;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)?.*$/;

export interface GuardStats {
  withheldBlocks: number;
  truncatedBlocks: number;
  withheldLines: number;
}

function allowedInfo(level: AssistanceLevel, info: string): boolean {
  const lang = info.toLowerCase();
  if (level >= 5) return true;
  if (level === 4) return ['pseudocode', 'pseudo', 'text', 'plaintext', 'txt', 'mermaid'].includes(lang);
  return ['text', 'plaintext', 'txt', 'mermaid'].includes(lang);
}

export class OutputGuard {
  readonly stats: GuardStats = { withheldBlocks: 0, truncatedBlocks: 0, withheldLines: 0 };
  private lineBuf = '';
  private inFence = false;
  private fenceMarker = '';
  private suppressing = false;
  private blockLines = 0;
  private truncatedThisBlock = false;

  constructor(private readonly level: AssistanceLevel) {}

  /** Feed a chunk of streamed text; returns the text that may be shown now. */
  push(chunk: string): string {
    if (this.level >= 6) return chunk;
    let out = '';
    this.lineBuf += chunk;
    let nl: number;
    while ((nl = this.lineBuf.indexOf('\n')) !== -1) {
      const line = this.lineBuf.slice(0, nl + 1);
      this.lineBuf = this.lineBuf.slice(nl + 1);
      out += this.processLine(line);
    }
    // Stream partial lines eagerly when they cannot be the start of a fence line.
    if (!this.inFence && this.lineBuf.length > 0 && !/^ {0,3}[`~]/.test(this.lineBuf) && !/^ {0,3}$/.test(this.lineBuf)) {
      out += this.lineBuf;
      this.lineBuf = '';
      this.partialEmitted = true;
    }
    return out;
  }

  /** Flush at end of stream. */
  end(): string {
    let out = '';
    if (this.lineBuf.length > 0) {
      out += this.processLine(this.lineBuf);
      this.lineBuf = '';
    }
    if (this.inFence && this.suppressing) {
      // Unterminated withheld fence: nothing else to emit; notice was already printed.
    }
    return out;
  }

  private partialEmitted = false;

  private notice(kind: 'withheld' | 'truncated'): string {
    const name = LEVEL_NAMES[this.level];
    return kind === 'withheld'
      ? `> [DevForge] A code block was withheld at assistance level ${this.level} (${name}). Ask for more help with \`devforge hint\` or \`--assistance <level>\`.\n`
      : `    … [DevForge] remainder withheld at level ${this.level} (${name}) — complete it yourself, or request level 6.\n`;
  }

  private processLine(line: string): string {
    // If the start of this line was already streamed, it was not a fence; pass through.
    if (this.partialEmitted) {
      this.partialEmitted = false;
      return this.inFence ? this.inFenceLine(line) : line;
    }
    const m = FENCE.exec(line.replace(/\n$/, ''));
    if (!this.inFence) {
      if (m) {
        this.inFence = true;
        this.fenceMarker = m[1]!;
        this.blockLines = 0;
        this.truncatedThisBlock = false;
        const info = m[2] ?? '';
        this.suppressing = !allowedInfo(this.level, info);
        if (this.suppressing) {
          this.stats.withheldBlocks++;
          return this.notice('withheld');
        }
        return line;
      }
      return line;
    }
    // Inside a fence: closing marker?
    if (m && m[1]!.startsWith(this.fenceMarker[0]!) && m[1]!.length >= this.fenceMarker.length && (m[2] ?? '') === '') {
      this.inFence = false;
      const wasSuppressing = this.suppressing;
      this.suppressing = false;
      return wasSuppressing ? '' : line;
    }
    return this.inFenceLine(line);
  }

  private inFenceLine(line: string): string {
    if (this.suppressing) {
      this.stats.withheldLines++;
      return '';
    }
    if (this.level === 5) {
      this.blockLines++;
      if (this.blockLines > PARTIAL_MAX_LINES) {
        this.stats.withheldLines++;
        if (!this.truncatedThisBlock) {
          this.truncatedThisBlock = true;
          this.stats.truncatedBlocks++;
          return this.notice('truncated');
        }
        return '';
      }
    }
    return line;
  }
}

/** Convenience for non-streaming text. */
export function guardText(level: AssistanceLevel, text: string): { text: string; stats: GuardStats } {
  const g = new OutputGuard(level);
  const out = g.push(text) + g.end();
  return { text: out, stats: g.stats };
}
