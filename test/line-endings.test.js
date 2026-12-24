/**
 * Line endings of the tracked text files.
 *
 * .gitattributes stores and checks out every text file with LF. A file with
 * CRLF in the index or in the working tree reads as changed on every line for
 * a contributor whose git does not convert line endings.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as path from 'path';
import { fileURLToPath } from 'url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * `git ls-files --eol` for the repository, one entry per tracked file, or
 * null where the tests do not run from a git checkout (an unpacked tarball).
 */
function trackedEol() {
  let out;
  try {
    const cdup = execFileSync('git', ['rev-parse', '--show-cdup'], { cwd: repoRoot, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (cdup.trim() !== '') return null;
    out = execFileSync('git', ['ls-files', '--eol'], { cwd: repoRoot, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
  return out.split('\n').filter(Boolean).map((line) => {
    const [info, file] = line.split('\t');
    const [index, worktree, attr] = info.trim().split(/\s+/);
    return { index, worktree, attr: attr ?? '', file };
  });
}

describe('line endings', () => {
  const entries = trackedEol();
  const skip = entries === null ? 'not a git checkout' : false;

  it('gives every tracked file a text or binary attribute', { skip }, () => {
    const unruled = entries.filter((e) => e.attr === 'attr/').map((e) => e.file);
    assert.deepStrictEqual(unruled, []);
  });

  it('stores every text file with LF', { skip }, () => {
    const stored = entries.filter((e) => e.index === 'i/crlf' || e.index === 'i/mixed').map((e) => e.file);
    assert.deepStrictEqual(stored, []);
  });

  it('has every text file with LF in the working tree', { skip }, () => {
    const checkedOut = entries.filter((e) => e.worktree === 'w/crlf' || e.worktree === 'w/mixed').map((e) => e.file);
    assert.deepStrictEqual(checkedOut, []);
  });
});
