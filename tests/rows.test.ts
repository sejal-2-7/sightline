import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterRows, sortRows } from '../src/data/rows.ts';
import type { FilterTest } from '../src/data/rows.ts';
import { createTable } from '../src/data/table.ts';

const table = createTable(
  ['City', 'Sales', 'Day'],
  [['Pune', '10', '2026-01-05 18:00'], ['', '20', '2026-01-06'], ['indore', '', '2026-01-07'], ['Delhi', '5', ''], ['pune', '10', '2026-01-04']],
);
const keep = (column: string, test: FilterTest, value = '') => [...filterRows(table, [{ id: 'f', column, test, value }])];

test('text filters ignore capitals', () => {
  assert.deepEqual(keep('c1', 'is', 'PUNE'), [0, 4]);
  assert.deepEqual(keep('c1', 'is-not', 'pune'), [1, 2, 3]);
  assert.deepEqual(keep('c1', 'contains', 'd'), [2, 3]);
  assert.deepEqual(keep('c1', 'blank'), [1]);
});

test('number filters leave blanks out', () => {
  assert.deepEqual(keep('c2', 'at-least', '10'), [0, 1, 4]);
  assert.deepEqual(keep('c2', 'at-most', '10'), [0, 3, 4]);
  assert.deepEqual(keep('c2', 'not-blank'), [0, 1, 3, 4]);
});

test('a date filter covers the whole day', () => {
  assert.deepEqual(keep('c3', 'is', '2026-01-05'), [0]);
  assert.deepEqual(keep('c3', 'at-most', '2026-01-05'), [0, 4]);
  assert.deepEqual(keep('c3', 'at-least', '2026-01-06'), [1, 2]);
});

test('a filter that is not finished lets everything through', () => {
  assert.equal(keep('c2', 'at-least', '').length, 5);
  assert.equal(keep('c2', 'at-least', 'ten').length, 5);
  assert.equal(keep('missing', 'is', 'x').length, 5);
  assert.equal(keep('c2', 'contains', '1').length, 5);
});

test('sorting keeps ties in order and puts blanks last both ways', () => {
  const all = filterRows(table, []);
  const sorted = (column: string, direction: 'up' | 'down') => [...sortRows(table, all, { column, direction })];
  assert.deepEqual(sorted('c2', 'up'), [3, 0, 4, 1, 2]);
  assert.deepEqual(sorted('c2', 'down'), [1, 0, 4, 3, 2]);
  assert.deepEqual(sorted('c1', 'up'), [3, 2, 0, 4, 1]);
  assert.deepEqual(sorted('c1', 'down'), [0, 4, 2, 3, 1]);
  assert.equal(sortRows(table, all, null), all);
});
