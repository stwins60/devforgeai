/**
 * Small, dependency-free terminal highlighter for streamed answers. Line-based (it never needs the
 * whole block), language-agnostic: comments, strings, numbers and common keywords; diff lines by prefix.
 */
const ESC = (open: number, close: number) => (s: string) => `\x1b[${open}m${s}\x1b[${close}m`;
const k = ESC(35, 39); // keyword: magenta
const str = ESC(32, 39); // string: green
const num = ESC(33, 39); // number: yellow
const com = ESC(2, 22); // comment: dim
const add = ESC(32, 39);
const del = ESC(31, 39);
const hunk = ESC(36, 39);

const KEYWORDS = new Set(
  (
    'const let var function return if else for while do switch case break continue new class extends implements interface type enum ' +
    'import export from as default async await try catch finally throw yield static public private protected readonly ' +
    'def lambda pass raise with in is not and or None True False self elif except ' +
    'fn mut pub impl struct trait use mod match loop where func go defer chan package select range ' +
    'null undefined true false this super void typeof instanceof resource variable module provider data output locals'
  ).split(' '),
);

export type FenceKind = 'diff' | 'code' | 'plain';

export function fenceKind(info: string): FenceKind {
  const lang = info.trim().toLowerCase();
  if (lang === 'diff' || lang === 'patch') return 'diff';
  if (lang === '' || lang === 'text' || lang === 'txt' || lang === 'pseudocode') return 'plain';
  return 'code';
}

export function highlightDiffLine(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return com(line);
  if (line.startsWith('@@')) return hunk(line);
  if (line.startsWith('+')) return add(line);
  if (line.startsWith('-')) return del(line);
  return line;
}

const TOKEN = /(\/\/.*$|#(?![!\[{]).*$|--\s.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)/g;

export function highlightCodeLine(line: string): string {
  return line.replace(TOKEN, (m, comment: string | undefined, s: string | undefined, n: string | undefined, word: string | undefined) => {
    if (comment) return com(comment);
    if (s) return str(s);
    if (n) return num(n);
    if (word && KEYWORDS.has(word)) return k(word);
    return m;
  });
}
