import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCell } from '../src/charts/format.ts';
import { random } from '../scripts/made-up.ts';
import { buildColumn, createTable, inferType, renameColumn, setCell, setColumnType } from '../src/data/table.ts';
import { parseDate, parseNumber } from '../src/data/values.ts';

test('reads numbers the way people write them', () => {
  const cases: [string, number, string][] = [
    ['1200', 1200, ''], ['1,200.5', 1200.5, ''], ['1,20,000', 120000, ''], ['12,34,567', 1234567, ''], ['-3', -3, ''], ['(300)', -300, ''],
    ['₹45.50', 45.5, '₹'], ['-$1,000', -1000, '$'], ['$-5', -5, '$'], ['12%', 12, '%'], ['.5', 0.5, ''], ['1e3', 1000, ''], [' 7 ', 7, ''], ['-0', 0, ''],
  ];
  for (const [text, value, unit] of cases) assert.deepEqual(parseNumber(text), { value, unit }, text);
  for (const text of ['', 'abc', '1,2', '1,00', '12,34', '1.2.3', '--5', '5 kg', '0x10', 'Infinity', '1e999', '$']) {
    assert.equal(parseNumber(text), null, text);
  }
});

test('reads dates in each order and refuses days that do not exist', () => {
  const day = Date.UTC(2026, 1, 3);
  assert.equal(parseDate('2026-02-03', 'ymd'), day);
  assert.equal(parseDate('3/2/2026', 'dmy'), day);
  assert.equal(parseDate('2/3/2026', 'mdy'), day);
  for (const text of ['3 Feb 2026', '3 February 2026', 'Feb 3, 2026', '3-Feb-2026']) assert.equal(parseDate(text, 'named'), day, text);
  assert.equal(parseDate('Feb 2026', 'named'), Date.UTC(2026, 1, 1));
  assert.equal(parseDate('2026-02', 'ymd'), Date.UTC(2026, 1, 1));
  assert.equal(parseDate('2026-02-03T10:30:00Z', 'ymd'), day + 10.5 * 3_600_000);
  assert.equal(parseDate('2026-02-03 10:30+05:30', 'ymd'), day + 5 * 3_600_000);
  for (const text of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-02-03 25:00', 'hello', '2026']) assert.ok(Number.isNaN(parseDate(text, 'ymd')), text);
  assert.equal(parseDate('2024-02-29', 'ymd'), Date.UTC(2024, 1, 29));
});

test('a column gets a type only when every filled cell agrees', () => {
  assert.equal(inferType(['1', '', 'n/a', '2.5']).type, 'number');
  assert.equal(inferType(['1', 'two']).type, 'text');
  assert.equal(inferType(['₹5', '$5']).type, 'text', 'two currencies cannot be added up');
  assert.equal(inferType(['5', '5%']).type, 'text');
  assert.equal(inferType(['02139', '10001']).type, 'text', 'codes keep their leading zeros');
  assert.equal(inferType(['', '']).type, 'text');
  assert.deepEqual(inferType(['13/01/2026', '02/03/2026']), { type: 'date', order: 'dmy', ambiguous: false });
  assert.deepEqual(inferType(['01/13/2026', '02/03/2026']), { type: 'date', order: 'mdy', ambiguous: false });
  assert.deepEqual(inferType(['01/02/2026', '02/03/2026']), { type: 'date', order: 'dmy', ambiguous: true });
});

test('a table copes with short rows, long rows and repeated or missing names', () => {
  const table = createTable(['A', 'a', ''], [['1'], ['2', 'x', 'y', 'extra']]);
  assert.deepEqual(table.columns.map((c) => c.name), ['A', 'a (2)', 'Column 3', 'Column 4']);
  assert.deepEqual(table.columns[3].raw, ['', 'extra']);
  assert.equal(table.rowCount, 2);
});

test('changing a type and back loses nothing', () => {
  const table = createTable(['Code'], [['7'], ['abc'], ['1,000']]);
  const asNumber = setColumnType(table, 'c1', { type: 'number' });
  const column = asNumber.columns[0];
  assert.ok(column.type === 'number');
  assert.deepEqual([...column.values], [7, NaN, 1000]);
  assert.equal(column.unreadable, 1);
  assert.deepEqual(setColumnType(asNumber, 'c1', { type: 'text' }), table);
});

test('editing a cell keeps the type, shares the other columns and leaves the old table alone', () => {
  const table = createTable(['N', 'T'], [['1', 'x'], ['2', 'y']]);
  const edited = setCell(table, 'c1', 1, 'oops');
  assert.equal(edited.columns[0].type, 'number');
  assert.equal(edited.columns[0].unreadable, 1);
  assert.equal(edited.columns[1], table.columns[1]);
  assert.equal(table.columns[0].raw[1], '2');
  assert.equal(setCell(table, 'c1', 9, 'x'), table);
});

test('after many random edits a column equals one built from scratch', () => {
  const next = random(5);
  const words = ['1', '2.5', 'red', '', 'blue', '₹9', 'n/a', '2026-01-02'];
  for (const type of ['number', 'text', 'date'] as const) {
    let table = createTable(['X'], Array.from({ length: 12 }, () => ['1']));
    table = setColumnType(table, 'c1', { type, order: 'ymd' });
    for (let i = 0; i < 400; i++) table = setCell(table, 'c1', Math.floor(next() * 12), words[Math.floor(next() * words.length)]);
    assert.deepEqual(table.columns[0], buildColumn('c1', 'X', table.columns[0].raw, type === 'date' ? { type, order: 'ymd' } : { type }));
  }
});

test('a column shows every cell with the same number of decimals', () => {
  const table = createTable(['Price', 'Year'], [['₹88.40', '2025'], ['₹5', '2026'], ['', '']]);
  assert.deepEqual([0, 1, 2].map((row) => formatCell(table.columns[0], row)), ['₹88.40', '₹5.00', '']);
  assert.equal(formatCell(table.columns[1], 0), '2025');
});

test('renaming refuses blanks and names already taken', () => {
  const table = createTable(['A', 'B'], [['1', '2']]);
  assert.equal(renameColumn(table, 'c1', ' Total ').columns[0].name, 'Total');
  assert.equal(renameColumn(table, 'c1', 'b'), table);
  assert.equal(renameColumn(table, 'c1', '  '), table);
});
