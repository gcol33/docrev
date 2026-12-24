/**
 * Comment authorship and reply threading, as shared by the comment listing,
 * the Word build, the reply command and the response letter.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';

import {
  splitCommentAuthor,
  threadParents,
  scanComments,
  appendReply,
  commentAuthorLabel,
} from '../lib/comment-threads.js';
import { getComments, formatCommentThread } from '../lib/annotations.js';
import { parseCommentsWithReplies } from '../lib/response.js';
import { prepareMarkdownWithMarkers } from '../lib/wordcomments.js';

describe('splitCommentAuthor', () => {
  it('reads the author before the first colon', () => {
    assert.deepStrictEqual(splitCommentAuthor('Reviewer 2: please clarify'), {
      author: 'Reviewer 2',
      text: 'please clarify',
      isReply: false,
    });
  });

  it('takes the reply marker off the author', () => {
    assert.deepStrictEqual(splitCommentAuthor('↪ Ben: agreed'), { author: 'Ben', text: 'agreed', isReply: true });
    assert.deepStrictEqual(splitCommentAuthor(' ↪Ben: agreed'), { author: 'Ben', text: 'agreed', isReply: true });
  });

  it('gives a reply the same author length as a comment', () => {
    const name = 'Camilla T Colding-Jørgensenxx'; // 29 characters
    assert.strictEqual(name.length, 29);
    assert.strictEqual(splitCommentAuthor(`${name}: x`).author, name);
    assert.strictEqual(splitCommentAuthor(`↪ ${name}: x`).author, name);
  });

  it('keeps names that hold punctuation', () => {
    assert.strictEqual(splitCommentAuthor('Dullinger, Stefan: ok').author, 'Dullinger, Stefan');
    assert.strictEqual(splitCommentAuthor('R1:no space').author, 'R1');
  });

  it('does not read a URL scheme, a time or a ratio as an author', () => {
    for (const content of ['see https://example.org for it', 'at 10:30 we met', 'Ratio 1:2 is odd here']) {
      assert.deepStrictEqual(splitCommentAuthor(content), { author: '', text: content, isReply: false });
    }
  });

  it('leaves a comment without an early colon unauthored', () => {
    const content = 'This sentence runs on for a while before: a colon';
    assert.deepStrictEqual(splitCommentAuthor(content), { author: '', text: content, isReply: false });
  });
});

describe('getComments authors', () => {
  it('reports a reply by its author and flags it', () => {
    const comments = getComments('Text {>>Ana: check<<}{>>↪ Ben: agreed<<} more.');
    assert.deepStrictEqual(comments.map((c) => [c.author, c.content, c.isReply === true]), [
      ['Ana', 'check', false],
      ['Ben', 'agreed', true],
    ]);
    assert.strictEqual(commentAuthorLabel(comments[1]), '↪ Ben');
    assert.strictEqual(commentAuthorLabel(comments[0]), 'Ana');
    assert.strictEqual(commentAuthorLabel({}), 'Anonymous');
  });

  it('round-trips formatCommentThread', () => {
    const text = formatCommentThread({ author: 'Ana', text: 'check' }, [{ author: 'Ben', text: 'agreed' }]);
    const [root, reply] = scanComments(text);
    assert.deepStrictEqual([root.author, root.isReply, reply.author, reply.isReply], ['Ana', false, 'Ben', true]);
  });
});

describe('threadParents', () => {
  const parentsOf = (text) => threadParents(text, scanComments(text));

  it('threads unmarked comments by adjacency', () => {
    assert.deepStrictEqual(parentsOf('{>>A: a<<} {>>B: b<<}{>>C: c<<} and more text {>>D: d<<}'), [null, 0, 0, null]);
    assert.deepStrictEqual(parentsOf('A {>>R1: a<<}[which\nplots]{.mark}\n  {>>Me: b<<}'), [null, 0]);
  });

  it('starts a new thread after any text, however short', () => {
    assert.deepStrictEqual(parentsOf('A {>>R1: unclear<<} and B {>>R2: cite<<}, {>>R3: why<<}'), [null, null, null]);
  });

  it('lets the marker alone decide once any comment carries it', () => {
    assert.deepStrictEqual(
      parentsOf('{>>A: a<<}{>>↪ B: b<<}{>>C: c<<} {>>D: d<<} text in between {>>↪ E: e<<}'),
      [null, 0, null, null, 3]
    );
  });
});

describe('appendReply', () => {
  it('writes an unmarked reply one space after the comment', () => {
    const text = 'A {>>R: q<<} b.';
    const out = appendReply(text, getComments(text)[0], 'Me', 'done');
    assert.strictEqual(out, 'A {>>R: q<<} {>>Me: done<<} b.');
  });

  it('marks the reply in a text whose replies are marked', () => {
    const text = 'A {>>R: q<<}{>>↪ B: r<<} and some more words {>>R2: q2<<} end.';
    const out = appendReply(text, getComments(text)[2], 'Me', 'done');
    assert.strictEqual(out, 'A {>>R: q<<}{>>↪ B: r<<} and some more words {>>R2: q2<<}{>>↪ Me: done<<} end.');

    const prepared = prepareMarkdownWithMarkers(out).comments;
    assert.deepStrictEqual(prepared.map((c) => [c.author, c.parentIdx]), [
      ['R', null],
      ['B', 0],
      ['R2', null],
      ['Me', 2],
    ]);
  });

  it('finds the comment again after an earlier reply moved it', () => {
    const text = 'A {>>R: one<<} b {>>R: two<<} c.';
    const comments = getComments(text);
    let out = appendReply(text, comments[0], 'Me', 'first');
    out = appendReply(out, comments[1], 'Me', 'second');
    assert.strictEqual(out, 'A {>>R: one<<} {>>Me: first<<} b {>>R: two<<} {>>Me: second<<} c.');
  });
});

describe('response letter threads', () => {
  it('lists two reviewers who comment on neighbouring words, in the letter and in Word', () => {
    const text = 'Both A {>>R1: unclear<<} and B {>>R2: cite this<<} hold.';
    assert.deepStrictEqual(parseCommentsWithReplies(text).map((c) => [c.author, c.replies.length]), [['R1', 0], ['R2', 0]]);
    assert.deepStrictEqual(prepareMarkdownWithMarkers(text).comments.map((c) => c.parentIdx), [null, null]);
  });

  it('keeps two comments on one line apart', () => {
    const text = 'First claim {>>R1: unclear<<} and a second claim {>>R2: cite this<<} end.';
    const comments = parseCommentsWithReplies(text);
    assert.deepStrictEqual(comments.map((c) => [c.author, c.text, c.replies.length]), [
      ['R1', 'unclear', 0],
      ['R2', 'cite this', 0],
    ]);
  });

  it('reads a comment that spans lines', () => {
    const comments = parseCommentsWithReplies('Intro.\nText {>>R1: spans\ntwo lines<<} {>>Me: ok<<} end.');
    assert.strictEqual(comments.length, 1);
    assert.strictEqual(comments[0].text, 'spans\ntwo lines');
    assert.strictEqual(comments[0].line, 2);
    assert.strictEqual(comments[0].context, 'Text   end.');
    assert.deepStrictEqual(comments[0].replies, [{ author: 'Me', text: 'ok' }]);
  });

  it('threads marked replies and keeps adjacent unrelated comments apart', () => {
    const text = 'Plants {>>A: first<<}{>>↪ Me: reply to A<<}{>>B: second<<}[grow]{.mark} here.';
    const comments = parseCommentsWithReplies(text);
    assert.deepStrictEqual(comments.map((c) => [c.author, c.replies.map((r) => `${r.author}: ${r.text}`)]), [
      ['A', ['Me: reply to A']],
      ['B', []],
    ]);
  });

  it('threads a reply written after the anchor span of its comment', () => {
    const comments = parseCommentsWithReplies('We {>>R1: which?<<}[sampled plots]{.mark} {>>Me: all of them<<} in May.');
    assert.strictEqual(comments.length, 1);
    assert.deepStrictEqual(comments[0].replies, [{ author: 'Me', text: 'all of them' }]);
  });

  it('threads the reply the reply command writes into a marked text', () => {
    const text = 'A {>>R: q<<}{>>↪ B: r<<} and some more words {>>R2: q2<<} end.';
    const out = appendReply(text, getComments(text)[2], 'Me', 'done');
    const comments = parseCommentsWithReplies(out);
    assert.deepStrictEqual(comments.map((c) => [c.author, c.replies.map((r) => r.author)]), [
      ['R', ['B']],
      ['R2', ['Me']],
    ]);
  });

  it('leaves out comments inside code and the resolved marker', () => {
    const text = '```\n{>>R1: in code<<}\n```\nProse {>>R1: real [RESOLVED]<<} end.';
    const comments = parseCommentsWithReplies(text);
    assert.deepStrictEqual(comments.map((c) => c.text), ['real']);
  });
});
