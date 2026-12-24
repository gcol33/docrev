/**
 * Citation validation utilities
 * Check that all [@cite] references exist in .bib file
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Citation, CitationValidation, CitationStats } from './types.js';
import { blankRanges, codeAndCommentRanges, codeSpanRanges, type TextRange } from './code-fences.js';
import { isCrossrefKey } from './crossref.js';

// A key in a bracketed group, as pandoc reads it: letters, digits and underscores with
// punctuation only between them, so a locator ("@Smith2020, p. 33") or a suffix after the
// key is not part of it. An "@" directly after a letter or digit is an address (a@b.org).
const GROUP_KEY = /(?<![\p{L}\p{N}])@([\p{L}\p{N}_]+(?:[:.#$%&+?<>~/-]+[\p{L}\p{N}_]+)*)/gu;

// Bracketed text within one paragraph, one level of inner brackets included: [@Key1; @Key2],
// [see @Key, p. 3], [see [A] @Key]. It is a citation group when it holds a key. The text of
// a link or image, [Profile @handle](url), is none unless it starts with the "@".
const IN_BRACKETS = String.raw`(?:[^[\]\n]|\n(?![ \t]*\r?\n))`;
const GROUP_BODY = String.raw`(?:${IN_BRACKETS}|\[${IN_BRACKETS}*\])+`;
const BRACKETED = new RegExp(String.raw`\[(?=@)${GROUP_BODY}\]|\[${GROUP_BODY}\](?!\()`, 'g');
// An inline citation: @Key, ending where the key ends. The closing lookahead also refuses
// a key character, so a lettered key (Smith2020b) cannot backtrack to a shorter key (Smith2020).
const INLINE_KEY = /@([A-Za-z][A-Za-z0-9_-]*\d{4}[a-z]?)(?![A-Za-z0-9_-])/g;

/**
 * The text as pandoc reads citations from it: fenced code blocks, inline code
 * and HTML comments blanked, every other character at its original offset.
 */
export function citableText(text: string): string {
  const prose = blankRanges(text, codeAndCommentRanges(text));
  return blankRanges(prose, codeSpanRanges(prose, []));
}

/**
 * The bracketed groups of a citable text that cite something, each with its
 * keys and their offsets.
 */
function citationGroups(source: string): Array<{ range: TextRange; keys: Array<{ key: string; offset: number }> }> {
  return [...source.matchAll(BRACKETED)].flatMap((group) => {
    const end = group.index + group[0].length;
    const keys = [...group[0].matchAll(GROUP_KEY)].map((m) => ({ key: m[1]!, offset: group.index + m.index }));
    return keys.length > 0 ? [{ range: [group.index, end] as TextRange, keys }] : [];
  });
}

/**
 * Extract all citation keys from markdown text
 * Handles: [@Key], [@Key1; @Key2], [see @Key, p. 3], @Key (inline). A bracketed
 * group may wrap over several lines; each key is reported on its own line.
 * Code and HTML comments hold no citations.
 * @param text - Markdown text to parse
 * @param file - Optional filename for context
 * @returns Array of citation objects, by line, bracketed before inline within a line
 */
export function extractCitations(text: string, file: string = ''): Citation[] {
  const source = citableText(text);

  const lineStarts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const lineAt = (offset: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const found: Array<{ key: string; line: number; bracketed: boolean; offset: number }> = [];

  const groups = citationGroups(source);
  for (const { keys } of groups) {
    for (const { key, offset } of keys) {
      if (!isCrossrefKey(key)) found.push({ key, line: lineAt(offset), bracketed: true, offset });
    }
  }

  // Inline citations, read with every bracketed group blanked out so a bracketed key is counted once
  const outside = blankRanges(source, groups.map(g => g.range));
  for (const match of outside.matchAll(INLINE_KEY)) {
    const key = match[1];
    if (key) found.push({ key, line: lineAt(match.index), bracketed: false, offset: match.index });
  }

  found.sort((a, b) => a.line - b.line || Number(b.bracketed) - Number(a.bracketed) || a.offset - b.offset);
  return found.map(({ key, line }) => ({ key, line, file }));
}

/**
 * Parse .bib file and extract all entry keys
 * @param bibPath - Path to bibliography file
 * @returns Set of citation keys found in the bib file
 */
export function parseBibFile(bibPath: string): Set<string> {
  const keys = new Set<string>();

  if (!fs.existsSync(bibPath)) {
    return keys;
  }

  const content = fs.readFileSync(bibPath, 'utf-8');

  // Pattern for bib entries: @type{key,
  const entryPattern = /@\w+\s*\{\s*([^,\s]+)\s*,/g;

  let match: RegExpExecArray | null;
  while ((match = entryPattern.exec(content)) !== null) {
    const key = match[1];
    if (key) {
      keys.add(key);
    }
  }

  return keys;
}

/**
 * Validate citations against bib file
 * @param mdFiles - Markdown files to check
 * @param bibPath - Path to .bib file
 * @returns Validation result with valid, missing, unused, and duplicate citations
 */
export function validateCitations(mdFiles: string[], bibPath: string): CitationValidation {
  // Collect all citations from markdown
  const allCitations: Citation[] = [];
  for (const file of mdFiles) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf-8');
    const citations = extractCitations(text, path.basename(file));
    allCitations.push(...citations);
  }

  // Get bib keys
  const bibKeys = parseBibFile(bibPath);

  // Categorize
  const valid: Citation[] = [];
  const missing: Citation[] = [];
  const citedKeys = new Set<string>();
  const keyOccurrences = new Map<string, Citation[]>();

  for (const citation of allCitations) {
    citedKeys.add(citation.key);

    // Track occurrences for duplicates
    if (!keyOccurrences.has(citation.key)) {
      keyOccurrences.set(citation.key, []);
    }
    keyOccurrences.get(citation.key)!.push(citation);

    if (bibKeys.has(citation.key)) {
      valid.push(citation);
    } else {
      missing.push(citation);
    }
  }

  // Find unused bib entries
  const unused = [...bibKeys].filter(key => !citedKeys.has(key));

  // Find duplicate citations (same key cited multiple times - not an error, just info)
  const duplicates = [...keyOccurrences.entries()]
    .filter(([key, occurrences]) => occurrences.length > 1)
    .map(([key, occurrences]) => ({ key, count: occurrences.length, locations: occurrences }));

  return { valid, missing, unused, duplicates };
}

/**
 * Get citation statistics
 * @param mdFiles - Markdown files to analyze
 * @param bibPath - Path to bibliography file
 * @returns Statistics object
 */
export function getCitationStats(mdFiles: string[], bibPath: string): CitationStats {
  const result = validateCitations(mdFiles, bibPath);
  const bibKeys = parseBibFile(bibPath);

  return {
    totalCitations: result.valid.length + result.missing.length,
    uniqueCited: new Set([...result.valid, ...result.missing].map(c => c.key)).size,
    valid: result.valid.length,
    missing: result.missing.length,
    missingKeys: [...new Set(result.missing.map(c => c.key))],
    bibEntries: bibKeys.size,
    unused: result.unused.length,
    unusedKeys: result.unused,
  };
}
