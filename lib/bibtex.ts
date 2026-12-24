/**
 * Reading BibTeX: the entries of a file and the fields of an entry.
 */

export interface BibBlock {
  /** Entry type in lower case (`article`). */
  type: string;
  key: string;
  /** Offset of the "@". */
  start: number;
  /** The entry as written, from "@" to its closing brace. */
  source: string;
}

/** Blocks that hold no bibliography entry. */
const NON_ENTRY_TYPES = new Set(['comment', 'string', 'preamble']);

/**
 * End of the brace group opening at `open`. A group that is never closed ends
 * before the next line that starts an entry, or at the end of the text, so one
 * missing brace does not hide the entries after it.
 */
function braceGroupEnd(text: string, open: number): number {
  let depth = 0;
  const brace = /[{}]/g;
  brace.lastIndex = open;
  for (let m = brace.exec(text); m !== null; m = brace.exec(text)) {
    depth += m[0] === '{' ? 1 : -1;
    if (depth === 0) return m.index + 1;
  }
  const next = /\n[ \t]*@\w+\s*\{/g;
  next.lastIndex = open;
  return next.exec(text)?.index ?? text.length;
}

/**
 * The entries of a BibTeX text in order. Read block by block, so an "@type{key,"
 * inside a field value or a `@comment` block is no entry; as in pandoc, a `%`
 * between entries comments out the rest of its line.
 */
export function scanBibEntries(text: string): BibBlock[] {
  const entries: BibBlock[] = [];
  const opener = /%[^\n]*|@(\w+)\s*\{/g;
  for (let m = opener.exec(text); m !== null; m = opener.exec(text)) {
    if (m[1] === undefined) continue;
    const type = m[1].toLowerCase();
    const end = braceGroupEnd(text, opener.lastIndex - 1);
    const key = text.slice(opener.lastIndex, end).match(/^\s*([^,\s{}]+)/)?.[1];
    if (key && !NON_ENTRY_TYPES.has(type)) {
      entries.push({ type, key, start: m.index, source: text.slice(m.index, end) });
    }
    opener.lastIndex = end;
  }
  return entries;
}

/**
 * One piece of a field value starting at `i`: `{...}` with nested braces
 * matched, `"..."` closed by the first quote outside braces, or a bare number
 * or macro name. Returns the piece without its delimiters and the index after
 * it. An unterminated piece runs to the end of the entry.
 */
function readValuePiece(entry: string, i: number): { value: string; next: number } {
  const open = entry[i];
  if (open === '{' || open === '"') {
    let depth = 0;
    for (let j = i + 1; j < entry.length; j++) {
      const ch = entry[j];
      if (ch === '{') depth++;
      else if (ch === '}') {
        if (depth === 0 && open === '{') return { value: entry.slice(i + 1, j), next: j + 1 };
        depth = Math.max(0, depth - 1);
      } else if (ch === '"' && open === '"' && depth === 0) {
        return { value: entry.slice(i + 1, j), next: j + 1 };
      }
    }
    return { value: entry.slice(i + 1), next: entry.length };
  }
  const bare = /[^\s,#}]*/y;
  bare.lastIndex = i;
  const value = bare.exec(entry)?.[0] ?? '';
  return { value, next: i + value.length };
}

/**
 * Fields of one BibTeX entry (`@type{key, name = value, ...}`), names in lower
 * case, values without their outer delimiters. Pieces joined with `#` are
 * concatenated; of a repeated field the first value is kept. Braces inside a
 * value are part of it.
 */
export function parseBibFields(entry: string): Map<string, string> {
  const fields = new Map<string, string>();
  const header = entry.match(/^\s*@\w+\s*\{\s*[^,\s]*\s*,?/);
  if (!header) return fields;

  const name = /[\s,]*([A-Za-z][\w:.+-]*)\s*=\s*/y;
  let i = header[0].length;
  for (;;) {
    name.lastIndex = i;
    const m = name.exec(entry);
    if (!m) break;
    i = name.lastIndex;

    let value = '';
    for (;;) {
      const piece = readValuePiece(entry, i);
      value += piece.value;
      const joiner = /\s*#\s*/y;
      joiner.lastIndex = piece.next;
      if (!joiner.test(entry)) {
        i = piece.next;
        break;
      }
      i = joiner.lastIndex;
    }

    const key = m[1]!.toLowerCase();
    if (!fields.has(key)) fields.set(key, value);
  }
  return fields;
}

/**
 * A field value as plain text: grouping braces removed, whitespace collapsed.
 * `{Pinus} invasions in {E}urope` reads `Pinus invasions in Europe`.
 */
export function bibPlainText(value: string): string {
  return value.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
