import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { IGNORE_FILE, INSTRUCTIONS_FILE, PROJECT_DIR } from '../config/paths.js';
import type { ResolvedConfig } from '../config/schema.js';
import { ALWAYS_SKIP_DIRS, estimateTokens, looksBinary, readIgnoreFile, walk } from '../context/engine.js';
import { globToRegExp, matchesAny } from '../context/glob.js';
import { safeResolve } from '../context/workspace.js';
import { DevForgeError } from '../errors.js';
import { listRepoFiles } from '../git/git.js';
import { redactSecrets } from '../security/secrets.js';
import { SensitiveFileMatcher } from '../security/sensitive-files.js';

/**
 * Read-only repository tools for the agent loop. Every path goes through the same rules as context
 * selection: workspace confinement (symlinks followed), sensitive files, .devforgeignore, config
 * excludes, size limits and secret redaction. Output is returned as untrusted data.
 */
export type ToolCall =
  | { tool: 'list_files'; dir?: string }
  | { tool: 'read_file'; path: string; start_line?: number; end_line?: number }
  | { tool: 'search'; query: string; dir?: string };

export interface ToolOutcome {
  ok: boolean;
  /** Text returned to the model (already redacted). */
  output: string;
  /** One-line description for the developer. */
  summary: string;
  /** Files whose content was returned (for the session's context record). */
  read: { path: string; tokens: number; redactions: number }[];
  /** Files refused (for transparency). */
  refused: { path: string; reason: string }[];
}

const MAX_LIST = 400;
const MAX_READ_LINES = 400;
const MAX_MATCHES = 60;

export class RepoTools {
  private readonly sensitive: SensitiveFileMatcher;
  private readonly ignore: RegExp[];
  private readonly exclude: RegExp[];
  private fileCache?: string[];

  constructor(
    private readonly root: string,
    private readonly config: ResolvedConfig,
  ) {
    this.sensitive = new SensitiveFileMatcher(config.context.exclude);
    this.ignore = readIgnoreFile(root).map(globToRegExp);
    this.exclude = config.context.exclude.map(globToRegExp);
  }

  /** Why a repository-relative path may not be read, or undefined when it may. */
  refusal(rel: string): string | undefined {
    if (rel.startsWith(`${PROJECT_DIR}/`) || rel === IGNORE_FILE || rel === INSTRUCTIONS_FILE) return 'devforge_file';
    if (rel.split('/').some((seg) => ALWAYS_SKIP_DIRS.has(seg))) return 'skipped_dir';
    if (this.sensitive.isSensitive(rel)) return 'sensitive';
    if (matchesAny(rel, this.ignore)) return 'devforgeignore';
    if (matchesAny(rel, this.exclude)) return 'config_exclude';
    return undefined;
  }

  files(): string[] {
    this.fileCache ??= ((this.config.context.respectGitignore ? listRepoFiles(this.root) : undefined) ?? walk(this.root)).filter((f) => !this.refusal(f)).sort();
    return this.fileCache;
  }

  run(call: ToolCall): ToolOutcome {
    try {
      switch (call.tool) {
        case 'list_files':
          return this.listFiles(call.dir);
        case 'read_file':
          return this.readFile(call.path, call.start_line, call.end_line);
        case 'search':
          return this.search(call.query, call.dir);
      }
    } catch (e) {
      const msg = e instanceof DevForgeError ? e.message : (e as Error).message;
      return { ok: false, output: `error: ${msg}`, summary: `${call.tool} failed: ${msg}`, read: [], refused: [] };
    }
  }

  private normDir(dir?: string): string {
    const d = (dir ?? '').replace(/\\/g, '/').replace(/^\.\/?/, '').replace(/\/+$/, '');
    if (d.split('/').includes('..') || d.startsWith('/')) throw new DevForgeError('path_outside_workspace', `Directory is outside the workspace: ${dir}`);
    return d;
  }

  private listFiles(dir?: string): ToolOutcome {
    const d = this.normDir(dir);
    const all = this.files().filter((f) => !d || f.startsWith(`${d}/`));
    const shown = all.slice(0, MAX_LIST);
    const more = all.length > shown.length ? `\n… ${all.length - shown.length} more (narrow with "dir")` : '';
    return { ok: true, output: shown.join('\n') + more, summary: `list_files ${d || '.'} → ${all.length} file(s)`, read: [], refused: [] };
  }

  private readFile(path: string, start?: number, end?: number): ToolOutcome {
    const { abs, rel } = safeResolve(this.root, path);
    const why = this.refusal(rel);
    if (why) return { ok: false, output: `refused: ${rel} cannot be read (${why}).`, summary: `read_file ${rel} refused (${why})`, read: [], refused: [{ path: rel, reason: why }] };
    const st = statSync(abs);
    if (!st.isFile()) throw new DevForgeError('usage', `${rel} is not a file.`);
    if (st.size > this.config.context.maxFileBytes) return { ok: false, output: `refused: ${rel} is larger than context.max_file_bytes.`, summary: `read_file ${rel} refused (too_large)`, read: [], refused: [{ path: rel, reason: 'too_large' }] };
    const buf = readFileSync(abs);
    if (looksBinary(buf)) return { ok: false, output: `refused: ${rel} is binary.`, summary: `read_file ${rel} refused (binary)`, read: [], refused: [{ path: rel, reason: 'binary' }] };
    const red = redactSecrets(buf.toString('utf8'));
    const lines = red.text.replace(/\r?\n$/, '').split('\n');
    const s = Math.max(1, Math.floor(start ?? 1));
    const e = Math.min(lines.length, Math.floor(end ?? s + MAX_READ_LINES - 1), s + MAX_READ_LINES - 1);
    const body = lines.slice(s - 1, e).map((l, i) => `${String(s + i).padStart(4)}| ${l}`).join('\n');
    const note = e < lines.length ? `\n… file has ${lines.length} lines; read more with start_line=${e + 1}` : '';
    const output = `<file path="${rel}" lines="${s}-${e}">\n${body}\n</file>${note}`;
    return { ok: true, output, summary: `read_file ${rel}:${s}-${e}`, read: [{ path: rel, tokens: estimateTokens(output), redactions: red.findings.length }], refused: [] };
  }

  private search(query: string, dir?: string): ToolOutcome {
    const q = query.trim().toLowerCase();
    if (q.length < 2 || q.length > 200) throw new DevForgeError('usage', 'search query must be 2-200 characters.');
    const d = this.normDir(dir);
    const out: string[] = [];
    let matches = 0;
    let filesHit = 0;
    for (const f of this.files()) {
      if (d && !f.startsWith(`${d}/`)) continue;
      let text: string;
      try {
        const abs = join(this.root, f);
        if (statSync(abs).size > this.config.context.maxFileBytes) continue;
        const buf = readFileSync(abs);
        if (looksBinary(buf)) continue;
        text = buf.toString('utf8');
      } catch {
        continue;
      }
      if (!text.toLowerCase().includes(q)) continue;
      filesHit++;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length && matches < MAX_MATCHES; i++) {
        if (lines[i]!.toLowerCase().includes(q)) {
          out.push(`${f}:${i + 1}: ${redactSecrets(lines[i]!.slice(0, 300)).text}`);
          matches++;
        }
      }
      if (matches >= MAX_MATCHES) break;
    }
    return {
      ok: true,
      output: out.length ? out.join('\n') + (matches >= MAX_MATCHES ? '\n… more matches; refine the query' : '') : 'no matches',
      summary: `search "${query}" → ${matches} match(es) in ${filesHit} file(s)`,
      read: [],
      refused: [],
    };
  }
}

/** Parse a ```devforge-tool fenced JSON call. Returns undefined when the text is not a tool call. */
export function parseToolCall(text: string): ToolCall | { error: string } | undefined {
  const m = /^\s*```devforge-tool[ \t]*\r?\n([\s\S]*?)\r?\n```/.exec(text);
  if (!m) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(m[1]!);
  } catch {
    return { error: 'tool call is not valid JSON' };
  }
  const o = raw as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
  const num = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : undefined);
  switch (o.tool) {
    case 'list_files':
      return { tool: 'list_files', dir: str('dir') };
    case 'read_file':
      return str('path') ? { tool: 'read_file', path: str('path')!, start_line: num('start_line'), end_line: num('end_line') } : { error: 'read_file needs "path"' };
    case 'search':
      return str('query') ? { tool: 'search', query: str('query')!, dir: str('dir') } : { error: 'search needs "query"' };
    default:
      return { error: `unknown tool ${JSON.stringify(o.tool)}; use list_files, read_file or search` };
  }
}
