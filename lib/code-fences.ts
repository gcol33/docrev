/**
 * Fenced code blocks and HTML comments of a markdown text
 */

export type TextRange = [number, number];

/**
 * The first fenced code block (``` or ~~~) that opens on a line starting at or
 * after `from`, fence lines included, or null. A fence closes on a line of the
 * same character, at least as long as the opening one and with no info string;
 * an unclosed fence runs to the end of the text. The info string of a backtick
 * fence holds no backtick, so a line that starts with inline code (```x``` ...)
 * opens nothing. Lines may end in \r\n.
 */
function nextFence(text: string, from: number): TextRange | null {
  let open: { marker: string; start: number } | null = null;
  let lineStart = from === 0 || text[from - 1] === '\n' ? from : text.indexOf('\n', from) + 1;
  if (lineStart === 0 && from !== 0) return null;
  while (lineStart <= text.length) {
    const lineBreak = text.indexOf('\n', lineStart);
    const lineEnd = lineBreak === -1 ? text.length : lineBreak;
    const m = text.slice(lineStart, lineEnd).match(/^ {0,3}(`{3,}|~{3,})([^\r]*)\r?$/);
    const marker = m?.[1];
    if (marker) {
      const info = m[2] ?? '';
      if (open === null) {
        if (marker[0] === '~' || !info.includes('`')) open = { marker, start: lineStart };
      } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && info.trim() === '') {
        return [open.start, lineEnd];
      }
    }
    lineStart = lineEnd + 1;
  }
  return open === null ? null : [open.start, text.length];
}

/**
 * Character ranges of the fenced code blocks of a text, fence lines included.
 */
export function fencedCodeRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  for (let fence = nextFence(text, 0); fence !== null; fence = nextFence(text, fence[1])) {
    ranges.push(fence);
  }
  return ranges;
}

/**
 * Character ranges of the fenced code blocks and HTML comments of a text.
 * Whichever opens first holds the other: a fence line inside a comment opens
 * no code block, and `<!--` inside a code block opens no comment.
 */
export function codeAndCommentRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  const nextComment = (from: number): TextRange | null => {
    const start = text.indexOf('<!--', from);
    const close = start === -1 ? -1 : text.indexOf('-->', start + 4);
    return close === -1 ? null : [start, close + 3];
  };
  let fence = nextFence(text, 0);
  let comment = nextComment(0);
  while (fence !== null || comment !== null) {
    const range: TextRange = comment === null || (fence !== null && fence[0] <= comment[0]) ? fence! : comment;
    ranges.push(range);
    if (fence !== null && fence[0] < range[1]) fence = nextFence(text, range[1]);
    if (comment !== null && comment[0] < range[1]) comment = nextComment(range[1]);
  }
  return ranges;
}

/**
 * The text with every range replaced by spaces. The ranges are in order and do
 * not overlap. Line breaks stay, so offsets and line numbers of the remaining
 * text are those of the original.
 */
export function blankRanges(text: string, ranges: TextRange[]): string {
  let out = '';
  let pos = 0;
  for (const [start, end] of ranges) {
    out += text.slice(pos, start) + text.slice(start, end).replace(/[^\r\n]/g, ' ');
    pos = end;
  }
  return out + text.slice(pos);
}
