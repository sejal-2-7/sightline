/**
 * The table: one typed array per column, plus the text exactly as it was typed or imported.
 *
 * Tables are never changed in place. Every edit returns a new table that shares the columns
 * it did not touch, so a chart can tell from the object alone whether it has to be redrawn.
 */
import { DATE_ORDERS, isBlank, looksLikeCode, parseDate, parseNumber } from './values.ts';
import type { DateOrder } from './values.ts';

export type ColumnType = 'number' | 'date' | 'text';

interface ColumnBase {
  id: string;
  name: string;
  /** The cells as text. Switching a column's type reads these again, so nothing is lost. */
  raw: readonly string[];
  /** Cells that hold something the column's type cannot read. They count as blank. */
  unreadable: number;
}

export interface NumberColumn extends ColumnBase {
  type: 'number';
  /** NaN marks a blank. */
  values: Float64Array;
  /** A currency sign or '%', when every cell carries the same one. */
  unit: string;
  /** The most decimals any cell was written with, so that a column of prices lines up. */
  decimals: number;
  /** Years are shown as 2026, not 2,026. */
  isYear: boolean;
}

export interface DateColumn extends ColumnBase {
  type: 'date';
  /** Milliseconds since 1970 in UTC. NaN marks a blank. */
  values: Float64Array;
  order: DateOrder;
  hasTime: boolean;
  /** True when day/month and month/day both fit every cell, so day first was assumed. */
  ambiguous: boolean;
}

export interface TextColumn extends ColumnBase {
  type: 'text';
  /** For each row, a position in `labels`, or BLANK. */
  codes: Int32Array;
  labels: readonly string[];
}

export type Column = NumberColumn | DateColumn | TextColumn;

export interface Table {
  columns: readonly Column[];
  rowCount: number;
}

/** The code of an empty cell in a text column. */
export const BLANK = -1;

export interface TypeChoice {
  type: ColumnType;
  order?: DateOrder;
  ambiguous?: boolean;
}

/** A column is a number or a date only if every cell with something in it agrees. */
export function inferType(raw: readonly string[]): TypeChoice {
  let filled = 0;
  let numeric = true;
  let unit: string | null = null;
  const orders = new Set<DateOrder>(DATE_ORDERS);

  for (const cell of raw) {
    if (isBlank(cell)) continue;
    filled++;
    if (numeric) {
      const parsed = parseNumber(cell);
      // Adding rupees to dollars would give a number that means nothing.
      if (!parsed || looksLikeCode(cell) || (unit !== null && unit !== parsed.unit)) numeric = false;
      else unit = parsed.unit;
    }
    for (const order of orders) if (Number.isNaN(parseDate(cell, order))) orders.delete(order);
    if (!numeric && orders.size === 0) return { type: 'text' };
  }
  if (filled === 0) return { type: 'text' };
  if (numeric) return { type: 'number' };
  const order = DATE_ORDERS.find((o) => orders.has(o));
  if (order) return { type: 'date', order, ambiguous: orders.has('dmy') && orders.has('mdy') };
  return { type: 'text' };
}

/** The date order that reads the most cells, for a column someone has told us holds dates. */
function bestOrder(raw: readonly string[]): DateOrder {
  let best: DateOrder = 'ymd';
  let most = 0;
  for (const order of DATE_ORDERS) {
    let readable = 0;
    for (const cell of raw) if (!Number.isNaN(parseDate(cell, order))) readable++;
    if (readable > most) {
      most = readable;
      best = order;
    }
  }
  return best;
}

export function buildColumn(id: string, name: string, raw: readonly string[], choice = inferType(raw)): Column {
  const n = raw.length;
  let unreadable = 0;

  if (choice.type === 'number') {
    const values = new Float64Array(n);
    const units = new Set<string>();
    let decimals = 0;
    let years = /\byear\b/i.test(name);
    for (let i = 0; i < n; i++) {
      const parsed = isBlank(raw[i]) ? null : parseNumber(raw[i]);
      if (parsed) {
        units.add(parsed.unit);
        const point = raw[i].indexOf('.');
        if (point >= 0) decimals = Math.max(decimals, /^\d*/.exec(raw[i].slice(point + 1))![0].length);
        if (!Number.isInteger(parsed.value) || parsed.value < 1000 || parsed.value > 2999) years = false;
      } else if (!isBlank(raw[i])) unreadable++;
      values[i] = parsed ? parsed.value : NaN;
    }
    const unit = units.size === 1 ? [...units][0] : '';
    return { type: 'number', id, name, raw, values, unit, decimals: Math.min(decimals, 10), isYear: years && units.size > 0, unreadable };
  }

  if (choice.type === 'date') {
    const order = choice.order ?? bestOrder(raw);
    const values = new Float64Array(n);
    let hasTime = false;
    for (let i = 0; i < n; i++) {
      const ms = isBlank(raw[i]) ? NaN : parseDate(raw[i], order);
      if (Number.isNaN(ms) && !isBlank(raw[i])) unreadable++;
      if (ms % 86_400_000 !== 0 && !Number.isNaN(ms)) hasTime = true;
      values[i] = ms;
    }
    return { type: 'date', id, name, raw, values, order, hasTime, ambiguous: choice.ambiguous ?? false, unreadable };
  }

  const codes = new Int32Array(n);
  const labels: string[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const label = raw[i].trim();
    if (label === '') {
      codes[i] = BLANK;
      continue;
    }
    let code = seen.get(label);
    if (code === undefined) {
      code = labels.length;
      labels.push(label);
      seen.set(label, code);
    }
    codes[i] = code;
  }
  return { type: 'text', id, name, raw, codes, labels, unreadable };
}

/** Gives every column a name, and no two the same. */
export function uniqueNames(header: readonly string[], width: number): string[] {
  const names: string[] = [];
  const taken = new Set<string>();
  for (let i = 0; i < width; i++) {
    const base = (header[i] ?? '').trim() || `Column ${i + 1}`;
    let name = base;
    for (let copy = 2; taken.has(name.toLowerCase()); copy++) name = `${base} (${copy})`;
    taken.add(name.toLowerCase());
    names.push(name);
  }
  return names;
}

/** Builds a table from a header and rows. Short rows are filled out with blanks. */
export function createTable(header: readonly string[], rows: readonly (readonly string[])[]): Table {
  const width = rows.reduce((most, row) => Math.max(most, row.length), header.length);
  const names = uniqueNames(header, width);
  const columns = names.map((name, c) => buildColumn(`c${c + 1}`, name, rows.map((row) => row[c] ?? '')));
  return { columns, rowCount: rows.length };
}

export function findColumn(table: Table, id: string | null): Column | undefined {
  return id === null ? undefined : table.columns.find((c) => c.id === id);
}

function replaceColumn(table: Table, id: string, change: (column: Column) => Column): Table {
  return { ...table, columns: table.columns.map((c) => (c.id === id ? change(c) : c)) };
}

/** How the column is being read now, so that a rebuild reads it the same way. */
export function choiceOf(column: Column): TypeChoice {
  if (column.type === 'date') return { type: 'date', order: column.order, ambiguous: column.ambiguous };
  return { type: column.type };
}

/** Changes one cell. The column keeps its type, so a typing slip cannot turn a chart to text. */
export function setCell(table: Table, columnId: string, row: number, text: string): Table {
  if (!Number.isInteger(row) || row < 0 || row >= table.rowCount) return table;
  return replaceColumn(table, columnId, (column) => {
    if (column.raw[row] === text) return column;
    return buildColumn(column.id, column.name, column.raw.with(row, text), choiceOf(column));
  });
}

export function setColumnType(table: Table, columnId: string, choice: TypeChoice): Table {
  return replaceColumn(table, columnId, (c) => buildColumn(c.id, c.name, c.raw, choice));
}

export function renameColumn(table: Table, columnId: string, name: string): Table {
  const trimmed = name.trim();
  if (trimmed === '') return table;
  if (table.columns.some((c) => c.id !== columnId && c.name.toLowerCase() === trimmed.toLowerCase())) return table;
  return replaceColumn(table, columnId, (c) => buildColumn(c.id, trimmed, c.raw, choiceOf(c)));
}
