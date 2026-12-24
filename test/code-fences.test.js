/**
 * One reading of fenced code blocks for every consumer: headings, word count,
 * citations, equations, grammar, spelling, paragraph blocks, Word import.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { codeSpanRanges, fencedCodeRanges, fencedLines } from '../lib/code-fences.js';
import { countWords } from '../lib/utils.js';
import { extractEquations } from '../lib/equations.js';
import { checkGrammar } from '../lib/grammar.js';
import { extractWords } from '../lib/spelling.js';
import { extractCitations } from '../lib/citations.js';
import { extractFirstHeading, extractHeader, findMarkdownHeadings } from '../lib/sections.js';
import { parseManuscriptBlocks } from '../lib/paragraph-markers.js';
import { generateSmartDiff } from '../lib/diff-engine.js';
import { stripBackMatter } from '../lib/journals.js';

const fencesOf = (text) => fencedCodeRanges(text).map(([a, b]) => text.slice(a, b));

describe('fencedCodeRanges', () => {
  it('reads fences inside list items and footnotes, as pandoc does', () => {
    assert.deepStrictEqual(fencesOf('- item\n\n    ```r\n    x\n    ```\n\nafter'), ['    ```r\n    x\n    ```']);
    assert.deepStrictEqual(fencesOf('- a\n    - b\n\n        ```\n        x\n        ```\n'), ['        ```\n        x\n        ```']);
    assert.deepStrictEqual(fencesOf('- ```r\n  x\n  ```\n\nafter'), ['- ```r\n  x\n  ```']);
    assert.deepStrictEqual(fencesOf('[^1]: note\n\n    ```\n    x\n    ```\n'), ['    ```\n    x\n    ```']);
  });

  it('does not read a fence in text indented as code', () => {
    assert.deepStrictEqual(fencesOf('para\n\n    ```\n    x\n    ```\n'), []);
    assert.deepStrictEqual(fencesOf('- item\n\npara\n\n    ```\n    x\n    ```\n'), []);
  });

  it('opens nothing at a fence that is never closed', () => {
    assert.deepStrictEqual(fencesOf('```\na\n\nmore text'), []);
    assert.deepStrictEqual(fencesOf('```\na\n\n~~~\nb\n~~~\n'), ['~~~\nb\n~~~']);
  });

  it('closes only on a bare line of the same character, at least as long', () => {
    assert.deepStrictEqual(fencesOf('````\n```\n~~~~\n```` r\n`````\nx'), ['````\n```\n~~~~\n```` r\n`````']);
  });

  it('flags the lines of a block', () => {
    assert.deepStrictEqual(fencedLines(['a', '```', 'x', '```', 'b', '~~~', '~~~']), [false, true, true, true, false, true, true]);
    assert.deepStrictEqual(fencedLines(['a\r', '```\r', 'x\r', '```\r', 'b']), [false, true, true, true, false]);
  });
});

describe('codeSpanRanges', () => {
  it('pairs runs of equal length within one paragraph', () => {
    const text = 'a `b` ``c`d`` \\` e `f\r\n\r\ng`';
    assert.deepStrictEqual(codeSpanRanges(text, []).map(([a, b]) => text.slice(a, b)), ['`b`', '``c`d``']);
  });
});

describe('consumers agree on what is code', () => {
  // A ~~~ block holding a ``` line, and a block in a list item.
  const text = [
    '# Real heading',
    '',
    'Two words',
    '',
    '~~~ r',
    '# not a heading',
    '```',
    'the the codeword $inner$ [@Code2020]',
    '~~~',
    '',
    '1. Item one',
    '',
    '    ```r',
    '    # neither this',
    '    the the listword $deep$ [@List2020]',
    '    ```',
    '',
    'Last $x$ word [@Prose2020]',
  ].join('\n');

  for (const [name, source] of [['LF', text], ['CRLF', text.replace(/\n/g, '\r\n')]]) {
    it(`with ${name} line endings`, () => {
      assert.deepStrictEqual(findMarkdownHeadings(source.split('\n')).map((h) => h.text), ['Real heading']);
      assert.strictEqual(countWords(source), 9);
      assert.deepStrictEqual(extractEquations(source).map((e) => e.content), ['x']);
      assert.deepStrictEqual(extractCitations(source).map((c) => c.key), ['Prose2020']);
      const words = extractWords(source).map((w) => w.word);
      assert.ok(words.includes('Last') && !words.includes('codeword') && !words.includes('listword'));
      assert.deepStrictEqual(checkGrammar(source).filter((i) => /the the/i.test(i.context)), []);
    });
  }

  it('keeps the prose after a fence that is never closed', () => {
    const open = 'One two\n\n```\n\nthree four [@Kept2020]';
    assert.strictEqual(countWords(open), 4);
    assert.deepStrictEqual(extractCitations(open).map((c) => c.key), ['Kept2020']);
  });

  it('keeps a code block whole when it holds a line of the other fence', () => {
    const blocks = parseManuscriptBlocks('# S\n\n~~~\n```\n\nx\n~~~\n\nProse one.\n\nProse two.', 's.md', 'S');
    assert.deepStrictEqual(blocks.map((b) => b.blockType), ['code', 'paragraph', 'paragraph']);
  });

  it('does not take a comment in code for a heading', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docrev-fence-'));
    const file = path.join(dir, 'a.md');
    fs.writeFileSync(file, '```r\n# load data\n```\n\n# Methods\n');
    assert.strictEqual(extractHeader(file), 'Methods');
    assert.strictEqual(extractFirstHeading(file), 'Methods');
    fs.rmSync(dir, { recursive: true, force: true });

    const { main, statement } = stripBackMatter('# Methods\n\nBody.\n\n## Funding\n\n```r\n# sum\n```\n\nGrant X.\n\n## Next\n\nMore.');
    assert.ok(statement.includes('Grant X.') && !main.includes('Grant X.'));
  });

  it('leaves a paragraph with a code block alone when Word returns its text unchanged', () => {
    const md = 'Some plain sentence stands here.\n```r\nx <- 1\n```';
    assert.strictEqual(generateSmartDiff(md, 'Some plain sentence stands here.').trim(), md);
  });
});
