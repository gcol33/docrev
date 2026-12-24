/**
 * BibTeX field reading and its use for the DOI lookup inputs.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import { parseBibFields, bibPlainText } from '../lib/bibtex.js';
import { parseBibEntries } from '../lib/doi.js';

describe('parseBibFields', () => {
  it('matches nested braces', () => {
    const fields = parseBibFields('@article{K,\n  title = {Global patterns of {Pinus} invasions},\n  year = {2020}\n}');
    assert.strictEqual(fields.get('title'), 'Global patterns of {Pinus} invasions');
    assert.strictEqual(fields.get('year'), '2020');
  });

  it('reads quoted, bare and concatenated values', () => {
    const fields = parseBibFields('@article{K, title = "A {"}quoted{"} title", year = 2020, month = jan, journal = "J. " # {Ecol.}}');
    assert.strictEqual(fields.get('title'), 'A {"}quoted{"} title');
    assert.strictEqual(fields.get('year'), '2020');
    assert.strictEqual(fields.get('month'), 'jan');
    assert.strictEqual(fields.get('journal'), 'J. Ecol.');
  });

  it('does not read a field name inside another value', () => {
    const fields = parseBibFields('@article{K,\n  abstract = {We set title = {Wrong} here},\n  booktitle = {Proceedings},\n  Title = {Right}\n}');
    assert.strictEqual(fields.get('title'), 'Right');
    assert.strictEqual(fields.get('booktitle'), 'Proceedings');
  });

  it('survives an unterminated value', () => {
    const fields = parseBibFields('@article{K, title = {Oops');
    assert.strictEqual(fields.get('title'), 'Oops');
    assert.strictEqual(parseBibFields('not an entry').size, 0);
  });

  it('turns a value into plain text', () => {
    assert.strictEqual(bibPlainText('{Pinus}  invasions in\n {E}urope'), 'Pinus invasions in Europe');
  });
});

describe('parseBibEntries fields', () => {
  let tempDir;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docrev-bibtex-'));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reads whole titles, authors and journals that contain braces', () => {
    const bibPath = path.join(tempDir, 'refs.bib');
    fs.writeFileSync(
      bibPath,
      `@article{Pinus2020,
  title = {Global patterns of {Pinus} invasions across the whole wide world and beyond it all},
  author = {M{\\"u}ller, A. and {World Health Organization}},
  journal = {Journal of {E}cology},
  year = 2020,
  doi = "https://doi.org/10.1000/x{1}"
}
`
    );

    const [entry] = parseBibEntries(bibPath);
    assert.strictEqual(entry.title, 'Global patterns of Pinus invasions across the whole wide world and beyond it all');
    assert.strictEqual(entry.authorRaw, 'M{\\"u}ller, A. and {World Health Organization}');
    assert.strictEqual(entry.journal, 'Journal of Ecology');
    assert.strictEqual(entry.year, 2020);
    assert.strictEqual(entry.doi, '10.1000/x{1}');
  });

  it('reads the skip marker and ignores one inside another field', () => {
    const bibPath = path.join(tempDir, 'skip.bib');
    fs.writeFileSync(
      bibPath,
      '@article{A, title = {One}, nodoi = {true}}\n\n@article{B, title = {Two}, note = {nodoi = true is a marker}}\n'
    );
    const entries = parseBibEntries(bibPath);
    assert.deepStrictEqual(entries.map((e) => e.skip), [true, false]);
  });
});
