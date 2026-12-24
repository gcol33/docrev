/**
 * Reading the fields of a BibTeX entry.
 */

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
  const header = entry.match(/^\s*@\w+\s*\{\s*[^,\s]*\s*,/);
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
