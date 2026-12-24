/**
 * Fenced code blocks, inline code spans and HTML comments of a markdown text
 */

export type TextRange = [number, number];

const FENCE_OPEN = /^([ \t]*)((?:(?:[-*+]|\d+[.)])[ \t]+)*)(`{3,}|~{3,})([^\r]*)\r?$/;
const FENCE_CLOSE = /^([ \t]*)(`{3,}|~{3,})[ \t]*\r?$/;
/** Start of a list item, definition or footnote, whose content continues on indented lines. */
const CONTAINER_START = /^([ \t]*)(?:([-*+:]|\(?(?:\d+|[A-Za-z]|#)[.)])([ \t]+)|\[\^[^\]\s]+\]:)/;

/** Width of a line's leading part in columns, a tab reaching to the next multiple of 4. */
function columns(prefix: string): number {
  let width = 0;
  for (const ch of prefix) width = ch === '\t' ? width + 4 - (width % 4) : width + 1;
  return width;
}

/**
 * The column at which the content of the list item, definition or footnote
 * holding the line at `lineStart` begins, or null when the line, indented by
 * `indent` columns, stands in none.
 */
function containerColumn(text: string, lineStart: number, indent: number): number | null {
  let outer = indent;
  let end = lineStart - 1;
  while (end > 0 && outer > 0) {
    const start = text.lastIndexOf('\n', end - 1) + 1;
    const line = text.slice(start, end);
    end = start - 1;
    if (line.trim() === '') continue;
    const at = columns(line.match(/^[ \t]*/)![0]);
    if (at >= outer) continue;
    const item = line.match(CONTAINER_START);
    if (item) {
      const content = item[2] === undefined ? at + 4 : columns(item[0]);
      if (content <= indent) return content;
    }
    outer = at;
  }
  return null;
}

/**
 * The first fenced code block (``` or ~~~) that opens on a line starting at or
 * after `from`, fence lines included, or null. A fence is indented by at most
 * three columns, counted from the content of the list item, definition or
 * footnote it stands in, and may open on the line of a list item. It closes on
 * a line of the same character, at least as long as the opening one and with no
 * info string. As in pandoc, a fence that is never closed opens nothing. The
 * info string of a backtick fence holds no backtick, so a line that starts with
 * inline code (```x``` ...) opens nothing either. Lines may end in \r\n.
 */
function nextFence(text: string, from: number): TextRange | null {
  const lineEndAt = (start: number): number => {
    const lineBreak = text.indexOf('\n', start);
    return lineBreak === -1 ? text.length : lineBreak;
  };
  let lineStart = from === 0 || text[from - 1] === '\n' ? from : lineEndAt(from) + 1;
  for (; lineStart < text.length; lineStart = lineEndAt(lineStart) + 1) {
    const lineEnd = lineEndAt(lineStart);
    const open = text.slice(lineStart, lineEnd).match(FENCE_OPEN);
    if (!open) continue;
    const [, space = '', bullets = '', marker = '', info = ''] = open;
    if (marker[0] === '`' && info.includes('`')) continue;

    const indent = columns(space);
    const outer = indent <= 3 ? 0 : containerColumn(text, lineStart, indent);
    if (outer === null || indent - outer > 3) continue;
    const base = bullets === '' ? outer : columns(space + bullets);

    for (let start = lineEnd + 1; start < text.length; ) {
      const end = lineEndAt(start);
      const close = text.slice(start, end).match(FENCE_CLOSE);
      if (close && close[2]![0] === marker[0] && close[2]!.length >= marker.length && columns(close[1]!) - base <= 3) {
        return [lineStart, end];
      }
      start = end + 1;
    }
  }
  return null;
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
 * For each line of a text, whether it belongs to a fenced code block, fence
 * lines included.
 */
export function fencedLines(lines: string[]): boolean[] {
  const fences = fencedCodeRanges(lines.join('\n'));
  let offset = 0;
  let fence = 0;
  return lines.map((line) => {
    const start = offset;
    offset += line.length + 1;
    while (fence < fences.length && fences[fence]![1] < start) fence++;
    return fence < fences.length && start >= fences[fence]![0];
  });
}

/**
 * Character ranges of the inline code spans of a text that lie outside its
 * fenced code blocks. A span opens with a run of backticks and closes with the
 * next run of the same length in the same paragraph.
 */
export function codeSpanRanges(text: string, fences: TextRange[]): TextRange[] {
  const ranges: TextRange[] = [];
  const run = /(?<!\\)`+/g;
  let fence = 0;
  let m: RegExpExecArray | null;
  while ((m = run.exec(text)) !== null) {
    while (fence < fences.length && fences[fence]![1] <= m.index) fence++;
    const inside = fences[fence];
    if (inside && m.index >= inside[0]) {
      run.lastIndex = inside[1];
      continue;
    }
    const contentStart = run.lastIndex;
    const paragraphBreak = /\n[ \t]*\r?\n/g;
    paragraphBreak.lastIndex = contentStart;
    const limit = Math.min(paragraphBreak.exec(text)?.index ?? text.length, inside ? inside[0] : text.length);
    const close = text.slice(contentStart, limit).match(new RegExp(`(?<!\`)${m[0]}(?!\`)`));
    if (close) {
      const end = contentStart + close.index! + m[0].length;
      ranges.push([m.index, end]);
      run.lastIndex = end;
    }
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

/** The text with every range put through `replace`. The ranges are in order and do not overlap. */
function mapRanges(text: string, ranges: TextRange[], replace: (part: string) => string): string {
  let out = '';
  let pos = 0;
  for (const [start, end] of ranges) {
    out += text.slice(pos, start) + replace(text.slice(start, end));
    pos = end;
  }
  return out + text.slice(pos);
}

/**
 * The text with every range replaced by spaces. Line breaks stay, so offsets
 * and line numbers of the remaining text are those of the original.
 */
export function blankRanges(text: string, ranges: TextRange[]): string {
  return mapRanges(text, ranges, (part) => part.replace(/[^\r\n]/g, ' '));
}

/** The text without the ranges. */
export function removeRanges(text: string, ranges: TextRange[]): string {
  return mapRanges(text, ranges, () => '');
}
