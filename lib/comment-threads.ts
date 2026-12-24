/**
 * Authorship and reply threading of CriticMarkup comments.
 *
 * A comment reads `{>>Author: text<<}`. A reply either carries the `↪ ` marker
 * before its author (`{>>↪ Author: text<<}`, the form written when comments
 * come from a Word document) or, in a document without any marker, directly
 * follows the comment it answers.
 */

/** Marker written before the author of a reply. */
export const REPLY_PREFIX = '↪ ';

/** An author name ends before this many characters. */
const MAX_AUTHOR_LENGTH = 30;

/**
 * Unmarked comments closer than this many characters to the previous comment
 * are replies to it.
 */
const ADJACENT_THRESHOLD = 10;

const REPLY_MARKER = /^\s*↪\s*/;
const REPLY_MARKED_COMMENT = /\{>>\s*↪/;
const COMMENT = /\{>>([\s\S]+?)<<\}/g;

export interface CommentParts {
  /** Author name without the reply marker, '' when the comment names none. */
  author: string;
  text: string;
  /** The comment carries the reply marker. */
  isReply: boolean;
}

export interface ScannedComment extends CommentParts {
  /** Text of a `[anchor]{.mark}` span that directly follows the comment. */
  anchor: string | null;
  start: number;
  /** End of the comment, or of its trailing anchor span when it has one. */
  end: number;
  fullMatch: string;
}

export interface ThreadSpan {
  start: number;
  end: number;
  isReply: boolean;
}

/**
 * A colon that belongs to the text and not to an "Author:" prefix: the one of
 * a URL scheme (`https://`) or one between two digits (`10:30`, `1:2`).
 */
function isTextColon(body: string, colon: number): boolean {
  if (body.startsWith('//', colon + 1)) return true;
  return /\d/.test(body[colon - 1] ?? '') && /\d/.test(body[colon + 1] ?? '');
}

/**
 * Split the content of a comment into author, text and reply marker. The
 * author is the text before the first colon when that colon comes within
 * MAX_AUTHOR_LENGTH characters; without an author the text is the content
 * unchanged (minus the reply marker).
 */
export function splitCommentAuthor(content: string): CommentParts {
  const marker = content.match(REPLY_MARKER);
  const isReply = marker !== null;
  const body = marker ? content.slice(marker[0].length) : content;

  const colon = body.indexOf(':');
  if (colon > 0 && colon < MAX_AUTHOR_LENGTH && !isTextColon(body, colon)) {
    const author = body.slice(0, colon).trim();
    if (author) return { author, text: body.slice(colon + 1).trim(), isReply };
  }
  return { author: '', text: body, isReply };
}

/**
 * The `[anchor]{.mark}` span that follows position `from`, whitespace allowed
 * in between. Brackets inside the anchor (`[[0..9]]{.mark}`, a citation) are
 * matched as pairs.
 */
export function trailingAnchor(text: string, from: number): { anchor: string; endIdx: number } | null {
  let i = from;
  while (i < text.length && /\s/.test(text[i] ?? '')) i++;
  if (text[i] !== '[') return null;
  let depth = 1;
  let j = i + 1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) break;
    }
    j++;
  }
  if (depth !== 0) return null;
  if (text.slice(j + 1, j + 8) !== '{.mark}') return null;
  return { anchor: text.slice(i + 1, j), endIdx: j + 8 };
}

/** Every `{>>...<<}` of a text in order, each with its trailing anchor span. */
export function scanComments(markdown: string): ScannedComment[] {
  const found: ScannedComment[] = [];
  const pattern = new RegExp(COMMENT.source, COMMENT.flags);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(markdown)) !== null) {
    const commentEnd = match.index + match[0].length;
    const trailing = trailingAnchor(markdown, commentEnd);
    const end = trailing ? trailing.endIdx : commentEnd;
    found.push({
      ...splitCommentAuthor(match[1] ?? ''),
      anchor: trailing ? trailing.anchor : null,
      start: match.index,
      end,
      fullMatch: markdown.slice(match.index, end),
    });
    // The anchor text is not searched for further comments.
    pattern.lastIndex = end;
  }
  return found;
}

/** Whether any comment of the text carries the reply marker. */
export function hasReplyMarkers(text: string): boolean {
  return REPLY_MARKED_COMMENT.test(text);
}

/**
 * For each comment, the index of the comment it replies to, or null for a
 * comment that starts a thread. `spans` are in document order.
 *
 * When any comment carries the reply marker, the marker alone decides: a
 * marked comment replies to the last unmarked one before it, however close two
 * unrelated comments stand. Without any marker, a comment that starts less
 * than ADJACENT_THRESHOLD characters after the previous one replies to the
 * comment that started that run.
 */
export function threadParents(spans: ThreadSpan[]): Array<number | null> {
  const marked = spans.some((s) => s.isReply);
  let root = -1;
  let lastEnd = -1;
  return spans.map((span, i) => {
    const gap = lastEnd >= 0 ? span.start - lastEnd : Infinity;
    const joins = marked ? span.isReply : gap < ADJACENT_THRESHOLD;
    lastEnd = span.end;
    if (!joins || root === -1) {
      root = i;
      return null;
    }
    return root;
  });
}

/**
 * Insert a reply directly after a comment. In a text whose replies carry the
 * marker the new reply gets it too; otherwise it is written unmarked, one
 * space after the comment, where adjacency makes it a reply.
 *
 * `comment.position` may predate earlier insertions into `text`: when the
 * comment is no longer there, its next occurrence from that position on is
 * used.
 */
export function appendReply(
  text: string,
  comment: { position: number; match: string },
  author: string,
  message: string
): string {
  let start = comment.position;
  if (!text.startsWith(comment.match, start)) {
    const later = text.indexOf(comment.match, Math.max(0, start));
    start = later !== -1 ? later : text.indexOf(comment.match);
    if (start === -1) return text;
  }
  const at = start + comment.match.length;
  const reply = hasReplyMarkers(text)
    ? `{>>${REPLY_PREFIX}${author}: ${message}<<}`
    : ` {>>${author}: ${message}<<}`;
  return text.slice(0, at) + reply + text.slice(at);
}

/** Author of a comment as shown in listings: replies keep their marker. */
export function commentAuthorLabel(
  comment: { author?: string; isReply?: boolean },
  fallback: string = 'Anonymous'
): string {
  return (comment.isReply ? REPLY_PREFIX : '') + (comment.author || fallback);
}
