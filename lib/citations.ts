/**
 * Citation validation utilities
 * Check that all [@cite] references exist in .bib file
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Citation, CitationValidation, CitationStats } from './types.js';
import { blankRanges, codeAndCommentRanges } from './code-fences.js';

// The key of one item of a bracketed group, as pandoc reads it: letters, digits and
// underscores with punctuation only between them, so a locator ("@Smith2020, p. 33")
// or a suffix after the key is not part of it.
const GROUP_ITEM_KEY = /@([\p{L}\p{N}_]+(?:[:.#$%&+?<>~/-]+[\p{L}\p{N}_]+)*)/u;
// pandoc-crossref labels share the citation syntax and are resolved by crossref.ts.
const CROSSREF_KEY = /^(?:fig|tbl|eq|sec|lst):/i;

// A bracketed group: [@Key], [@Key1; @Key2], also wrapped over the lines of one paragraph.
const BRACKET_GROUP = /\[@((?:[^\]\n]|\n(?![ \t]*\r?\n))+)\]/g;
// An inline citation: @Key, ending where the key ends. The closing lookahead also refuses
// a key character, so a lettered key (Smith2020b) cannot backtrack to a shorter key (Smith2020).
const INLINE_KEY = /@([A-Za-z][A-Za-z0-9_-]*\d{4}[a-z]?)(?![A-Za-z0-9_-])/g;

/**
 * The text as pandoc reads citations from it: fenced code blocks and HTML
 * comments blanked, every other character at its original offset.
 */
export function citableText(text: string): string {
  return blankRanges(text, codeAndCommentRanges(text));
}

/**
 * Extract all citation keys from markdown text
 * Handles: [@Key], [@Key1; @Key2], [@Key, p. 3], @Key (inline). A bracketed
 * group may wrap over several lines; each key is reported on its own line.
 * Fenced code blocks and HTML comments hold no citations.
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

  for (const match of source.matchAll(BRACKET_GROUP)) {
    // The group from its first "@" on, split into its items at ";"
    let itemStart = match.index + 1;
    for (const item of match[0].slice(1, -1).split(';')) {
      const keyMatch = item.match(GROUP_ITEM_KEY);
      const key = keyMatch?.[1];
      if (keyMatch && key && !CROSSREF_KEY.test(key)) {
        const offset = itemStart + (keyMatch.index ?? 0);
        found.push({ key, line: lineAt(offset), bracketed: true, offset });
      }
      itemStart += item.length + 1;
    }
  }

  // Inline citations, read with every bracketed group blanked out so a bracketed key is counted once
  const outside = source.replace(BRACKET_GROUP, m => m.replace(/[^\r\n]/g, ' '));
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
