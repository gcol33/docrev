/**
 * Shared utility functions
 */

import * as fs from 'fs';
import * as path from 'path';
import { stripAnnotations } from './annotations.js';
import { codeAndCommentRanges, removeRanges } from './code-fences.js';

/**
 * Find the docrev package root by walking up from a directory inside the
 * package until a `package.json` appears. Works both from source
 * (`lib/commands` → repo root) and from the compiled package
 * (`dist/lib/commands` → the installed package root) — a fixed number of
 * `..` segments cannot serve both layouts.
 */
export function packageRoot(fromDir: string): string {
  let dir = fromDir;
  for (;;) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return fromDir;
    dir = parent;
  }
}

/**
 * Count the words of a manuscript's prose.
 *
 * What is not prose is removed first: frontmatter, fenced code, table rows,
 * images with their captions, attribute and CriticMarkup braces, citations
 * and cross-references, emphasis markers and horizontal rules. Link text is
 * kept, since a reader reads it as part of the sentence. Heading text is
 * kept and only the marker removed.
 *
 * A pattern that removes a delimited construct is bounded by that
 * construct's own closing delimiter, and one that has no closing delimiter
 * on the same line is bounded to a single line. A negated class that can
 * match a newline runs from one construct to the NEXT one when the first is
 * unterminated, and takes the prose between them with it, which is how a
 * table-cell pattern came to delete whole paragraphs standing between two
 * tables.
 *
 * HTML comments are dropped first: pandoc strips them from every output, so
 * a paragraph anchor or a note left for a co-author never reaches the reader
 * or the journal, and must not reach the count either.
 *
 * @param text - Markdown text
 * @returns Word count
 */
const ORDERED_MARKER = /^([ \t]*)(?:\(?\d+[.)]|#\.)[ \t]+/;

/**
 * Drop the numbers of ordered-list items, which pandoc renders as list
 * numbering rather than text. A list starts only after a blank line or at the
 * start of the text and runs until the next blank line that is not followed by
 * an item or an indented continuation, so a wrapped line of prose that happens
 * to begin with "2023." keeps its number.
 */
function stripListMarkers(text: string): string {
  let inList = false;
  let previousBlank = true;
  return text.split('\n').map(line => {
    const blank = line.trim() === '';
    const marker = ORDERED_MARKER.test(line);
    if (marker && (previousBlank || inList)) {
      inList = true;
    } else if (previousBlank && !blank && !/^[ \t]+/.test(line)) {
      inList = false;
    }
    previousBlank = blank;
    return marker && inList ? line.replace(ORDERED_MARKER, '$1') : line;
  }).join('\n');
}

// CriticMarkup is resolved as the build resolves it (insertions and the new text of
// substitutions stay, deletions and comments go), so a reviewer's multi-line comment
// never counts toward the manuscript.
export function countWords(text: string): number {
  const resolved = stripAnnotations(text);
  const prose = stripListMarkers(removeRanges(resolved, codeAndCommentRanges(resolved)));
  const withoutFrontmatter = prose.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '');
  const withoutTables = withoutFrontmatter
    .split('\n')
    .filter(line => !/^\s*\|/.test(line))
    .join('\n');

  return withoutTables
    .replace(/!\[[^\]]*\]\([^)\n]*\)/g, '') // Remove images, caption and all
    .replace(/\[[^\]\n]*@[^\]\n]*\]/g, '') // Remove bracketed citations, brackets included
    .replace(/\[([^\]]+)\]\([^)\n]+\)/g, '$1') // Keep link text
    .replace(/^[ \t]*#+[ \t]*/gm, '') // Remove heading markers
    .replace(/\{[^}\n]*\}/g, '') // Remove CriticMarkup and attributes
    .replace(/@[\w-]+(?::[\w-]+)?/g, '') // Remove bare citations and cross-references
    .replace(/\*\*|__|[*_`]/g, '') // Remove formatting
    .replace(/^[ \t]*[-=*_]{3,}[ \t]*$/gm, '') // Remove horizontal rules
    .split(/\s+/)
    .filter(w => /[\p{L}\p{N}]/u.test(w)).length;
}

/**
 * Count the words inside pipe-table cells, which `countWords` drops.
 *
 * A journal that counts "tables" toward its word limit may mean the caption
 * alone and may mean every cell; reporting the two separately lets a profile
 * say which, instead of the counter deciding for it. Alignment rows carry no
 * words and are skipped.
 *
 * @param text - Markdown text
 * @returns Word count inside table cells
 */
export function countTableCellWords(text: string): number {
  const cells = text
    .split('\n')
    .filter(line => /^\s*\|/.test(line))
    .filter(line => !/^[ \t]*\|[\s:|+=-]*$/.test(line))
    .map(line => line.replace(/\|/g, ' '))
    .join('\n');
  return cells.trim() ? countWords(cells) : 0;
}

/**
 * Count the words of figure captions, which `countWords` removes with the
 * image. A caption is sentences the reader reads, and journals that state
 * what their word limit covers name it, so it is measured rather than lost.
 *
 * @param text - Markdown text
 * @returns Word count across image captions
 */
export function countFigureCaptionWords(text: string): number {
  const captions = [...text.matchAll(/!\[([^\]]*)\]\([^)\n]*\)/g)]
    .map(m => m[1] ?? '')
    .join('\n');
  return captions.trim() ? countWords(captions) : 0;
}

/**
 * Levenshtein edit distance between two strings.
 * Shared by command typo suggestions, config-key typo detection, and
 * similar-filename suggestions.
 */
export function levenshtein(a: string, b: string): number {
  const matrix: number[][] = Array(b.length + 1)
    .fill(null)
    .map(() => Array(a.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) matrix[0]![i] = i;
  for (let j = 0; j <= b.length; j++) matrix[j]![0] = j;
  for (let j = 1; j <= b.length; j++) {
    for (let i = 1; i <= a.length; i++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[j]![i] = Math.min(
        matrix[j]![i - 1]! + 1,
        matrix[j - 1]![i]! + 1,
        matrix[j - 1]![i - 1]! + cost
      );
    }
  }
  return matrix[b.length]![a.length]!;
}

/**
 * Normalize whitespace in text
 * @param text - Input text
 * @returns Normalized text
 */
export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/ +/g, ' ')
    .trim();
}

/**
 * Escape XML special characters
 * @param str - Input string
 * @returns XML-safe string
 */
export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Escape LaTeX special characters
 * @param text - Text to escape
 * @returns Escaped text
 */
export function escapeLatex(text: string): string {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([#$%&_{}])/g, '\\$1')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\n/g, ' ');
}
