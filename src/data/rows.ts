/** Filtering and sorting. Both work on lists of row numbers and leave the table alone. */
import { BLANK, findColumn } from './table.ts';
import type { Column, Table } from './table.ts';
import { parseDate, parseNumber } from './values.ts';

export type FilterTest = 'is' | 'is-not' | 'contains' | 'at-least' | 'at-most' | 'blank' | 'not-blank';

export interface Filter {
  id: string;
  column: string;
  test: FilterTest;
  value: string;
}

export function testsFor(column: Column): readonly FilterTest[] {
  return column.type === 'text'
    ? ['is', 'is-not', 'contains', 'blank', 'not-blank']
    : ['at-least', 'at-most', 'is', 'is-not', 'blank', 'not-blank'];
}

/**
 * Turns a filter into a yes/no question about a row. Returns null while the filter is not
 * usable yet (nothing typed, or not a number), which leaves every row in.
 */
export function compileFilter(table: Table, filter: Filter): ((row: number) => boolean) | null {
  const column = findColumn(table, filter.column);
  if (!column || !testsFor(column).includes(filter.test)) return null;

  if (column.type === 'text') {
    const { codes, labels } = column;
    if (filter.test === 'blank') return (row) => codes[row] === BLANK;
    if (filter.test === 'not-blank') return (row) => codes[row] !== BLANK;
    const wanted = filter.value.trim().toLowerCase();
    if (wanted === '') return null;
    const matches = labels.map((label) =>
      filter.test === 'contains' ? label.toLowerCase().includes(wanted) : label.toLowerCase() === wanted,
    );
    if (filter.test === 'is-not') return (row) => codes[row] === BLANK || !matches[codes[row]];
    return (row) => codes[row] !== BLANK && matches[codes[row]];
  }

  const { values } = column;
  if (filter.test === 'blank') return (row) => Number.isNaN(values[row]);
  if (filter.test === 'not-blank') return (row) => !Number.isNaN(values[row]);
  let wanted: number;
  if (column.type === 'number') wanted = parseNumber(filter.value)?.value ?? NaN;
  else {
    // The date picker always gives year-month-day, whatever order the column is written in.
    wanted = parseDate(filter.value, 'ymd');
    if (Number.isNaN(wanted)) wanted = parseDate(filter.value, column.order);
  }
  if (Number.isNaN(wanted)) return null;

  if (column.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(filter.value.trim())) {
    // "On or before 5 March" has to include 5 March at 6 pm.
    const next = wanted + 86_400_000;
    if (filter.test === 'at-most') return (row) => values[row] < next;
    if (filter.test === 'is') return (row) => values[row] >= wanted && values[row] < next;
    if (filter.test === 'is-not') return (row) => !(values[row] >= wanted && values[row] < next);
  }
  switch (filter.test) {
    case 'at-least': return (row) => values[row] >= wanted;
    case 'at-most': return (row) => values[row] <= wanted;
    case 'is-not': return (row) => values[row] !== wanted;
    default: return (row) => values[row] === wanted;
  }
}

/** The rows that pass every filter, in table order. */
export function filterRows(table: Table, filters: readonly Filter[]): Int32Array {
  const tests = filters.map((f) => compileFilter(table, f)).filter((t) => t !== null);
  const kept = new Int32Array(table.rowCount);
  let n = 0;
  for (let row = 0; row < table.rowCount; row++) {
    if (tests.every((test) => test(row))) kept[n++] = row;
  }
  return kept.slice(0, n);
}

export interface Sort {
  column: string;
  direction: 'up' | 'down';
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Sorts a list of rows. Ties keep their order, and blanks go last whichever way it is sorted. */
export function sortRows(table: Table, rows: Int32Array, sort: Sort | null): Int32Array {
  const column = findColumn(table, sort?.column ?? null);
  if (!column || !sort) return rows;

  let rank: ArrayLike<number>;
  if (column.type === 'text') {
    const order = column.labels.map((_, code) => code).sort((a, b) => byName.compare(column.labels[a], column.labels[b]));
    const position = new Float64Array(order.length);
    order.forEach((code, i) => {
      // Labels that compare equal share a place, or the tie would not keep row order.
      const tied = i > 0 && byName.compare(column.labels[order[i - 1]], column.labels[code]) === 0;
      position[code] = tied ? position[order[i - 1]] : i;
    });
    rank = Float64Array.from(column.codes, (code) => (code === BLANK ? NaN : position[code]));
  } else rank = column.values;

  const sign = sort.direction === 'up' ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const x = rank[a];
    const y = rank[b];
    if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
    // Sorting is stable, so a tie leaves the two rows as they were.
    return (x - y) * sign;
  });
}
