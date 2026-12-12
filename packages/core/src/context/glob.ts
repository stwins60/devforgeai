/**
 * Minimal gitignore-style glob → RegExp conversion (no external dependency).
 * Supports `*`, `**`, `?`, character classes, leading `/` anchoring, trailing `/` directory match.
 * Patterns without a `/` match at any depth (gitignore semantics).
 */
export function globToRegExp(pattern: string): RegExp {
  let p = pattern.trim();
  let anchored = false;
  if (p.startsWith('/')) {
    anchored = true;
    p = p.slice(1);
  }
  let dirOnly = false;
  if (p.endsWith('/')) {
    dirOnly = true;
    p = p.slice(0, -1);
  }
  if (!anchored && p.includes('/') && !p.startsWith('**/')) anchored = true;

  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!;
    if (c === '*') {
      if (p[i + 1] === '*') {
        const atSegmentStart = i === 0 || p[i - 1] === '/';
        const followedBySlash = p[i + 2] === '/';
        if (atSegmentStart && followedBySlash) {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '[') {
      const end = p.indexOf(']', i);
      if (end === -1) re += '\\[';
      else {
        re += p.slice(i, end + 1);
        i = end;
      }
    } else if ('\\^$.|+(){}'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  const prefix = anchored ? '^' : '^(?:.*/)?';
  // A pattern matching a directory also matches everything under it.
  const suffix = dirOnly ? '/.*$' : '(?:/.*)?$';
  return new RegExp(prefix + re + suffix);
}

export function matchesAny(relPath: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((r) => r.test(relPath));
}
