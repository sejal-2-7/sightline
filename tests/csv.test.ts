import assert from 'node:assert/strict';
import { test } from 'node:test';
import { random } from '../scripts/made-up.ts';
import { detectDelimiter, parseCsv, writeCsv } from '../src/data/csv.ts';

test('reads quotes, line breaks inside cells, and both kinds of line ending', () => {
  const { rows, problems } = parseCsv('a,b\r\n"x, y","say ""hi"""\n"two\nlines",\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'say "hi"'], ['two\nlines', '']]);
  assert.deepEqual(problems, []);
});

test('skips empty lines and the byte-order mark, and needs no newline at the end', () => {
  assert.deepEqual(parseCsv('\ufeffa,b\n\n1,2').rows, [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('').rows, []);
  assert.deepEqual(parseCsv('a,').rows, [['a', '']]);
  assert.deepEqual(parseCsv('a\rb\r').rows, [['a'], ['b']]);
});

test('finds the delimiter, and is not fooled by commas inside quotes', () => {
  assert.equal(detectDelimiter('a;b\n"1,5";2\n"2,5";3'), ';');
  assert.equal(detectDelimiter('a\tb\tc\n1,000\t2\t3'), '\t');
  assert.equal(detectDelimiter('a|b\n1|2'), '|');
  assert.equal(detectDelimiter('only one column\nhello'), ',');
});

test('says so when a quote is never closed, and keeps the text', () => {
  const { rows, problems } = parseCsv('a,b\n1,"oops\n2,3');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /row 2/);
  assert.deepEqual(rows, [['a', 'b'], ['1', 'oops\n2,3']]);
});

test('anything written can be read back exactly', () => {
  const next = random(1);
  const pieces = ['a', '"', ',', '\n', '\r', ' ', ';', '\t', '₹', '', '1'];
  for (let round = 0; round < 3000; round++) {
    const width = 1 + Math.floor(next() * 4);
    const rows = Array.from({ length: 1 + Math.floor(next() * 5) }, () =>
      Array.from({ length: width }, () => Array.from({ length: Math.floor(next() * 5) }, () => pieces[Math.floor(next() * pieces.length)]).join('')),
    );
    assert.deepEqual(parseCsv(writeCsv(rows), ',').rows, rows);
  }
});
