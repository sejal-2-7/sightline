/** The saved file: a table, its filters and its charts. Anything read back is checked first. */
import { buildColumn, choiceOf, findColumn } from './data/table.ts';
import type { Column, ColumnType, Table, TypeChoice } from './data/table.ts';
import { DATE_ORDERS } from './data/values.ts';
import type { DateOrder } from './data/values.ts';
import type { Filter, FilterTest } from './data/rows.ts';
import { KINDS, MEASURES } from './charts/spec.ts';
import type { ChartSpec } from './charts/spec.ts';

export interface Workspace {
  name: string;
  table: Table;
  filters: Filter[];
  charts: ChartSpec[];
}

interface SavedColumn {
  id: string;
  name: string;
  type: ColumnType;
  order?: DateOrder;
  ambiguous?: boolean;
  cells: readonly string[];
}

export interface SavedWorkspace {
  format: 'sightline';
  version: 1;
  name: string;
  columns: SavedColumn[];
  filters: Filter[];
  charts: ChartSpec[];
}

export function saveWorkspace({ name, table, filters, charts }: Workspace): SavedWorkspace {
  const columns = table.columns.map((c) => ({ id: c.id, name: c.name, ...choiceOf(c), cells: c.raw }));
  return { format: 'sightline', version: 1, name, columns, filters, charts };
}

const TESTS: readonly FilterTest[] = ['is', 'is-not', 'contains', 'at-least', 'at-most', 'blank', 'not-blank'];
const TYPES: readonly ColumnType[] = ['number', 'date', 'text'];
const DATE_UNITS = ['auto', 'day', 'week', 'month', 'quarter', 'year'] as const;

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const oneOf = <T>(options: readonly T[], v: unknown): v is T => options.includes(v as T);

function fail(what: string): never {
  throw new Error(`This file cannot be opened: ${what}.`);
}

function readColumn(saved: unknown, rowCount: number): Column {
  if (!isObject(saved) || !isText(saved.id) || !isText(saved.name) || !oneOf(TYPES, saved.type)) fail('a column is damaged');
  const { cells, order } = saved;
  if (!Array.isArray(cells) || !cells.every(isText)) fail(`the cells of ${saved.name} are damaged`);
  if (cells.length !== rowCount) fail('its columns are not all the same length');
  if (order !== undefined && !oneOf(DATE_ORDERS, order)) fail(`${saved.name} has an unknown date order`);
  const choice: TypeChoice = { type: saved.type, order, ambiguous: saved.ambiguous === true };
  return buildColumn(saved.id, saved.name, cells, choice);
}

export function readWorkspace(saved: unknown): Workspace {
  if (!isObject(saved) || saved.format !== 'sightline') fail('it was not made by Sightline');
  if (saved.version !== 1) fail('it was made by a newer version of Sightline');
  if (!isText(saved.name) || !Array.isArray(saved.columns)) fail('parts of it are missing');
  if (!Array.isArray(saved.filters) || !Array.isArray(saved.charts)) fail('parts of it are missing');

  const first: unknown = saved.columns[0];
  const rowCount = isObject(first) && Array.isArray(first.cells) ? first.cells.length : 0;
  const columns = saved.columns.map((c) => readColumn(c, rowCount));
  if (new Set(columns.map((c) => c.id)).size !== columns.length) fail('two columns share an id');
  const table: Table = { columns, rowCount };

  const filters = saved.filters.map((f): Filter => {
    if (!isObject(f) || !isText(f.id) || !isText(f.column) || !isText(f.value) || !oneOf(TESTS, f.test)) fail('a filter is damaged');
    if (!findColumn(table, f.column)) fail('a filter uses a column that is not there');
    return { id: f.id, column: f.column, test: f.test, value: f.value };
  });

  const charts = saved.charts.map((c): ChartSpec => {
    if (!isObject(c) || !isText(c.id) || !isText(c.title) || !isText(c.x)) fail('a chart is damaged');
    const { y, series, bins } = c;
    if (!oneOf(KINDS, c.kind) || !oneOf(MEASURES, c.measure) || !oneOf(DATE_UNITS, c.dateUnit)) fail('a chart is damaged');
    if (!oneOf(['value', 'label'] as const, c.order) || typeof c.stacked !== 'boolean') fail('a chart is damaged');
    if ((y !== null && !isText(y)) || (series !== null && !isText(series))) fail('a chart is damaged');
    if (bins !== 'auto' && !(typeof bins === 'number' && Number.isInteger(bins) && bins >= 1 && bins <= 200)) fail('a chart is damaged');
    return {
      id: c.id, kind: c.kind, title: c.title, x: c.x, y, measure: c.measure, series,
      dateUnit: c.dateUnit, order: c.order, stacked: c.stacked, bins,
    };
  });
  return { name: saved.name, table, filters, charts };
}
