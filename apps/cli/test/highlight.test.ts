import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fenceKind, highlightCodeLine, highlightDiffLine } from '../src/highlight.js';

const strip = (s: string) => s.replace(/\x1b\[\d+m/g, '');

test('fence kinds', () => {
  assert.equal(fenceKind('diff'), 'diff');
  assert.equal(fenceKind(' ts'), 'code');
  assert.equal(fenceKind('pseudocode'), 'plain');
  assert.equal(fenceKind(''), 'plain');
});

test('code highlighting colours tokens without changing the text', () => {
  const line = 'const n = 42; // the answer "x"';
  const out = highlightCodeLine(line);
  assert.equal(strip(out), line);
  assert.match(out, /\x1b\[35mconst\x1b\[39m/);
  assert.match(out, /\x1b\[33m42\x1b\[39m/);
  assert.match(out, /\x1b\[2m\/\/ the answer "x"\x1b\[22m/, 'strings inside comments stay comment-coloured');
  assert.equal(strip(highlightCodeLine("s = 'it\\'s' # py")), "s = 'it\\'s' # py");
});

test('diff lines are coloured by prefix', () => {
  assert.match(highlightDiffLine('+added'), /^\x1b\[32m/);
  assert.match(highlightDiffLine('-removed'), /^\x1b\[31m/);
  assert.match(highlightDiffLine('@@ -1 +1 @@'), /^\x1b\[36m/);
  assert.match(highlightDiffLine('--- a/x'), /^\x1b\[2m/);
  assert.equal(highlightDiffLine(' context'), ' context');
});
