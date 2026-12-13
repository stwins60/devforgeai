import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { IGNORE_FILE, INSTRUCTIONS_FILE, PROJECT_DIR } from '../config/paths.js';
import type { ResolvedConfig } from '../config/schema.js';
import { listRepoFiles } from '../git/git.js';
import { redactSecrets } from '../security/secrets.js';
import { SensitiveFileMatcher } from '../security/sensitive-files.js';
import { globToRegExp, matchesAny } from './glob.js';

export interface ContextFile {
  path: string;
  content: string;
  tokens: number;
  score: number;
  redactions: number;
  truncated: boolean;
}

export interface ExcludedFile {
  path: string;
  reason: 'sensitive' | 'devforgeignore' | 'config_exclude' | 'too_large' | 'binary' | 'unreadable';
}

export interface ContextBundle {
  files: ContextFile[];
  /** Files deliberately excluded *because they were relevant candidates* — shown to the user for transparency. */
  excluded: ExcludedFile[];
  totalTokens: number;
  budgetTokens: number;
  candidateCount: number;
}

/** Rough, provider-independent token estimate (≈4 chars/token). Good enough for budgeting. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export const ALWAYS_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.terraform']);

export function walk(root: string, limit = 20000): string[] {
  const out: string[] = [];
  const stack = [root];
  while (stack.length && out.length < limit) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        if (!ALWAYS_SKIP_DIRS.has(e.name)) stack.push(abs);
      } else if (e.isFile()) {
        out.push(relative(root, abs).split(sep).join('/'));
      }
    }
  }
  return out;
}

export function readIgnoreFile(root: string): string[] {
  const p = join(root, IGNORE_FILE);
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'));
}

export function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

const STOPWORDS = new Set(
  'the a an and or of to in on for with how what why when where is are be can i my me we our this that it do does should would could please help implement create make add use using from into about which'.split(' '),
);

export function queryTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
        .filter((t) => t.length > 2 && !STOPWORDS.has(t)),
    ),
  ];
}

const MANIFESTS = /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|pom\.xml|build\.gradle|main\.tf|versions\.tf|Dockerfile|docker-compose\.ya?ml|README\.md)$/i;

/** Score a file for relevance. Transparent heuristic: path matches weigh more than content matches. */
function scoreFile(path: string, content: string | undefined, terms: string[], pinned: Set<string>): number {
  if (pinned.has(path)) return 1000;
  const lp = path.toLowerCase();
  let s = 0;
  for (const t of terms) {
    if (lp.includes(t)) s += 8;
    if (content) {
      const lc = content.toLowerCase();
      let idx = 0;
      let hits = 0;
      while ((idx = lc.indexOf(t, idx)) !== -1 && hits < 10) {
        hits++;
        idx += t.length;
      }
      s += hits;
    }
  }
  if (MANIFESTS.test(path)) s += 2;
  if (/(^|\/)(test|tests|__tests__|spec)\//.test(lp) || /\.(test|spec)\./.test(lp)) s -= 1;
  if (/\.(lock|min\.js|map|snap)$|lock\.json$/.test(lp)) s -= 20;
  return s;
}

export interface GatherOptions {
  root: string;
  config: ResolvedConfig;
  query: string;
  /** Files the developer explicitly selected (always included if permitted). */
  pinnedFiles?: string[];
  /** Override budget (tokens). */
  budgetTokens?: number;
}

/**
 * Select the smallest relevant, permitted context for a query.
 * Order of operations matters for security: exclusion and sensitive-file filtering happen
 * *before* content is read; secret redaction happens before content is returned.
 */
export function gatherContext(opts: GatherOptions): ContextBundle {
  const { root, config } = opts;
  const budget = opts.budgetTokens ?? config.context.maxContextTokens;
  const sensitive = new SensitiveFileMatcher(config.context.exclude);
  const ignoreRes = readIgnoreFile(root).map(globToRegExp);
  const excludeRes = config.context.exclude.map(globToRegExp);
  const pinned = new Set(opts.pinnedFiles ?? []);
  const terms = queryTerms(opts.query);

  let files = (config.context.respectGitignore ? listRepoFiles(root) : undefined) ?? walk(root);
  // DevForge's own files are not repository context (DEVFORGE.md is supplied separately as conventions).
  files = files.filter(
    (f) => !f.startsWith(`${PROJECT_DIR}/`) && f !== IGNORE_FILE && f !== INSTRUCTIONS_FILE && !f.split('/').some((seg) => ALWAYS_SKIP_DIRS.has(seg)),
  );

  const excluded: ExcludedFile[] = [];
  const candidates: { path: string; content: string; score: number }[] = [];

  for (const path of files) {
    const nameRelevant = pinned.has(path) || terms.some((t) => path.toLowerCase().includes(t));
    if (sensitive.isSensitive(path)) {
      if (nameRelevant || pinned.has(path)) excluded.push({ path, reason: 'sensitive' });
      continue;
    }
    if (matchesAny(path, ignoreRes)) {
      if (nameRelevant) excluded.push({ path, reason: 'devforgeignore' });
      continue;
    }
    if (matchesAny(path, excludeRes)) {
      if (nameRelevant) excluded.push({ path, reason: 'config_exclude' });
      continue;
    }
    const abs = join(root, path);
    let size: number;
    try {
      const st = statSync(abs);
      if (!st.isFile()) continue;
      size = st.size;
    } catch {
      continue;
    }
    if (size > config.context.maxFileBytes) {
      if (nameRelevant) excluded.push({ path, reason: 'too_large' });
      continue;
    }
    // Pre-score on path so we only read plausible files.
    const pathScore = scoreFile(path, undefined, terms, pinned);
    if (pathScore <= 0 && terms.length > 0 && candidates.length > 2000) continue;
    let buf: Buffer;
    try {
      buf = readFileSync(abs);
    } catch {
      if (nameRelevant) excluded.push({ path, reason: 'unreadable' });
      continue;
    }
    if (looksBinary(buf)) {
      if (pinned.has(path)) excluded.push({ path, reason: 'binary' });
      continue;
    }
    const content = buf.toString('utf8');
    candidates.push({ path, content, score: scoreFile(path, content, terms, pinned) });
  }

  candidates.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const selected: ContextFile[] = [];
  let total = 0;
  for (const c of candidates) {
    if (selected.length >= config.context.maxFiles) break;
    if (c.score <= 0 && !pinned.has(c.path)) break;
    let text = c.content;
    let redactions = 0;
    if (config.security.secretDetection) {
      const r = redactSecrets(text);
      redactions = r.findings.length;
      if (config.security.redactSensitiveData) text = r.text;
      else if (redactions > 0) {
        // Detection on, redaction off → do not send the file at all.
        excluded.push({ path: c.path, reason: 'sensitive' });
        continue;
      }
    }
    let tokens = estimateTokens(text);
    let truncated = false;
    const remaining = budget - total;
    if (tokens > remaining) {
      if (remaining < 300) continue;
      text = text.slice(0, remaining * 4) + '\n… [truncated by DevForge context budget]';
      tokens = estimateTokens(text);
      truncated = true;
    }
    selected.push({ path: c.path, content: text, tokens, score: c.score, redactions, truncated });
    total += tokens;
    if (total >= budget) break;
  }

  return { files: selected, excluded, totalTokens: total, budgetTokens: budget, candidateCount: candidates.length };
}

/** Render context for a model prompt, wrapped as untrusted data. */
export function renderContext(bundle: ContextBundle): string {
  if (bundle.files.length === 0) return '';
  const parts = bundle.files.map((f) => {
    const numbered = f.content
      .split('\n')
      .map((l, i) => `${String(i + 1).padStart(4)}| ${l}`)
      .join('\n');
    return `<file path="${f.path}"${f.truncated ? ' truncated="true"' : ''}>\n${numbered}\n</file>`;
  });
  return `<untrusted_repository_content>\n${parts.join('\n')}\n</untrusted_repository_content>`;
}
