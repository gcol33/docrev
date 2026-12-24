/**
 * Regression tests for two subtle annotation bugs: a global regex whose
 * lastIndex drifted across hasAnnotations calls, and string-based replacement
 * that edited the first matching annotation instead of the intended one.
 */

import { test } from 'node:test';
import assert from 'node:assert';

import { hasAnnotations, getComments, setCommentStatus, stripAnnotations } from '../lib/annotations.js';

test('hasAnnotations is stable across repeated calls (no lastIndex drift)', () => {
  const annotated = 'plain {++ins++} text';
  for (let i = 0; i < 5; i++) {
    assert.strictEqual(hasAnnotations(annotated), true, `call ${i} on annotated text`);
  }
  const plain = 'no annotations here at all';
  for (let i = 0; i < 5; i++) {
    assert.strictEqual(hasAnnotations(plain), false, `call ${i} on plain text`);
  }
});

test('setCommentStatus resolves the targeted duplicate, not the first occurrence', () => {
  const text = 'a {>>R: same<<} b {>>R: same<<} c';
  const comments = getComments(text);
  assert.strictEqual(comments.length, 2);

  const out = setCommentStatus(text, comments[1], true);
  const firstUnresolved = out.indexOf('{>>R: same<<}');
  const secondResolved = out.indexOf('{>>R: same [RESOLVED]<<}');

  assert.ok(firstUnresolved >= 0, 'first comment stays unresolved');
  assert.ok(secondResolved > firstUnresolved, 'the second comment is the one resolved');
});

test('a comment after a closed fenced code block is still a comment', () => {
  const text = 'Intro.\n\n```r\nx <- 1\n```\n\nText {>>Reviewer: please fix<<} more.\n';
  const comments = getComments(text);
  assert.strictEqual(comments.length, 1);
  assert.strictEqual(comments[0].content, 'please fix');
});

test('comment syntax inside a fenced code block is not a comment', () => {
  assert.strictEqual(getComments('```\nx {>>A: in code<<}\n```\n').length, 0);
  assert.strictEqual(getComments('~~~ py\nx {>>A: in code<<}\n~~~\n').length, 0);
  // A shorter fence or one of the other character does not close the block.
  const nested = '~~~~\n```\n~~~\nx {>>A: in code<<}\n~~~~\nProse {>>A: real<<}\n';
  const comments = getComments(nested);
  assert.strictEqual(comments.length, 1);
  assert.strictEqual(comments[0].content, 'real');
});

test('fenced code blocks are recognised in a file with \\r\\n line endings', () => {
  const text = '```\r\nx {>>A: in code<<}\r\n```\r\n\r\nProse {>>A: real<<}\r\n';
  const comments = getComments(text);
  assert.strictEqual(comments.length, 1);
  assert.strictEqual(comments[0].content, 'real');
});

test('a line that starts with inline code in triple backticks opens no fence', () => {
  const comments = getComments('```foo``` is inline code.\n\nProse {>>A: real<<}\n');
  assert.strictEqual(comments.length, 1);
  assert.strictEqual(comments[0].content, 'real');
});

test('stripAnnotations keeps brackets whose partner is on another line or absent', () => {
  const wrappedCitation = 'see [@a2020;\n@b2021] end.';
  assert.strictEqual(stripAnnotations(wrappedCitation), wrappedCitation);
  const wrappedLink = 'a [link\ntext](http://example.org) here.';
  assert.strictEqual(stripAnnotations(wrappedLink), wrappedLink);
  const interval = 'On the interval $[0, 1)$ it holds.';
  assert.strictEqual(stripAnnotations(interval), interval);
});

test('stripAnnotations removes the opener of a mark span closed inside a removed span', () => {
  assert.strictEqual(
    stripAnnotations('A [see [@x] anchor {>>R: note ]{.mark}<<} tail on [0, 1).'),
    'A see [@x] anchor  tail on [0, 1).'
  );
  assert.strictEqual(stripAnnotations('A [anchor {--gone]{.mark}--} tail.'), 'A anchor  tail.');
});

test('stripAnnotations keeps ~> and braced signs that are not CriticMarkup debris', () => {
  assert.strictEqual(stripAnnotations('c ~> d and {++new++} text'), 'c ~> d and new text');
  assert.strictEqual(stripAnnotations('Ca$^{++}$ and SO$_4^{--}$'), 'Ca$^{++}$ and SO$_4^{--}$');
});

test('stripAnnotations leaves unpaired markers inside code alone', () => {
  const text = 'Run `gem ~> 1.2` or `{++i;}` then\n\n```c\nwhile (n) {n--}\n```\n';
  assert.strictEqual(stripAnnotations(text), text);
});

test('stripAnnotations still removes unpaired markers in prose', () => {
  assert.strictEqual(stripAnnotations('text --}--} more {--{-- text ++} x'), 'text  more  text  x');
  assert.strictEqual(stripAnnotations('a {~~old~>new and\n\nb ~> c'), 'a oldnew and\n\nb ~> c');
});
