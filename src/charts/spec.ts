/** What a chart shows. This is all that gets saved; everything drawn is worked out from it. */
import { findColumn } from '../data/table.ts';
import type { Column, Table } from '../data/table.ts';
import type { DateUnit } from './format.ts';

export type ChartKind = 'bar' | 'line' | 'scatter' | 'pie' | 'histogram';
export type Measure = 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max';

export const KINDS: readonly ChartKind[] = ['bar', 'line', 'scatter', 'pie', 'histogram'];
export const MEASURES: readonly Measure[] = ['count', 'sum', 'mean', 'median', 'min', 'max'];

export interface ChartSpec {
  id: string;
  kind: ChartKind;
  /** Empty means "describe the chart for me". */
  title: string;
  x: string;
  /** The column being measured. Scatter charts put it on the vertical axis. */
  y: string | null;
  measure: Measure;
  /** Splits the chart into one series per value of this text column. */
  series: string | null;
  dateUnit: DateUnit | 'auto';
  order: 'value' | 'label';
  stacked: boolean;
  /** Roughly how many bars a histogram has. */
  bins: number | 'auto';
}

const isMeasurable = (c: Column | undefined) => c?.type === 'number';
const isContinuous = (c: Column | undefined) => c?.type === 'number' || c?.type === 'date';

/** The columns that make sense in each slot, so that the menus offer nothing unusable. */
export function columnsFor(table: Table, kind: ChartKind, slot: 'x' | 'y' | 'series'): Column[] {
  return table.columns.filter((c) => {
    if (slot === 'series') return c.type === 'text';
    if (slot === 'y') return isMeasurable(c);
    switch (kind) {
      case 'line': return isContinuous(c);
      case 'scatter': return isContinuous(c);
      case 'histogram': return isMeasurable(c);
      case 'pie': return c.type === 'text';
      case 'bar': return true;
    }
  });
}

/** Can the parts be added up into a whole? An average of averages cannot. */
export const addsUp = (measure: Measure) => measure === 'count' || measure === 'sum';

/** Says what is stopping a chart from being drawn, or null when nothing is. */
export function checkSpec(table: Table, spec: ChartSpec): string | null {
  const x = findColumn(table, spec.x);
  const y = findColumn(table, spec.y);
  if (!x) return 'Pick a column to chart.';
  if (!columnsFor(table, spec.kind, 'x').includes(x)) {
    if (spec.kind === 'line') return `A line needs dates or numbers along the bottom, and ${x.name} is text. Try a bar chart.`;
    if (spec.kind === 'scatter') return `A scatter chart needs numbers or dates, and ${x.name} is text.`;
    if (spec.kind === 'histogram') return `A histogram needs a number column, and ${x.name} is not one.`;
    return `A pie needs a text column to split by, and ${x.name} is not one. Try a bar chart.`;
  }
  if (spec.kind === 'histogram') return null;
  if (spec.kind === 'scatter') {
    if (!isMeasurable(y)) return 'Pick a number column for the vertical axis.';
  } else if (spec.measure !== 'count' && !isMeasurable(y)) return 'Pick a number column to measure.';
  if (spec.kind === 'pie' && !addsUp(spec.measure)) return 'A pie shows parts of a whole, so it can only use a count or a total.';
  return null;
}

/** Whether the series split is in use. Pies and histograms do not have one. */
export function hasSeries(table: Table, spec: ChartSpec): boolean {
  return spec.kind !== 'pie' && spec.kind !== 'histogram' && findColumn(table, spec.series)?.type === 'text';
}

/** Bars are stacked only when the stack's height means something. */
export function isStacked(table: Table, spec: ChartSpec): boolean {
  return spec.kind === 'bar' && spec.stacked && addsUp(spec.measure) && hasSeries(table, spec);
}

/** A column of mostly different values (names, IDs) makes a poor set of bars. */
function groupsWell(column: Column, rowCount: number): boolean {
  return column.type === 'text' && column.labels.length > 1 && column.labels.length <= Math.max(12, rowCount / 4);
}

/** A first version of each kind of chart, using the first columns that suit it. */
export function startingSpec(table: Table, kind: ChartKind, id: string): ChartSpec {
  const numbers = table.columns.filter((c) => c.type === 'number' && !c.isYear);
  const dates = table.columns.filter((c) => c.type === 'date');
  const groups = table.columns.filter((c) => groupsWell(c, table.rowCount));
  const fallback = columnsFor(table, kind, 'x')[0];
  const y = numbers[0]?.id ?? null;
  const spec: ChartSpec = {
    id, kind, title: '', x: fallback?.id ?? '', y, measure: y ? 'sum' : 'count',
    series: null, dateUnit: 'auto', order: 'value', stacked: false, bins: 'auto',
  };
  if (kind === 'bar' || kind === 'pie') spec.x = (groups[0] ?? fallback)?.id ?? '';
  if (kind === 'line') spec.x = (dates[0] ?? fallback)?.id ?? '';
  if (kind === 'histogram') spec.x = (numbers[0] ?? fallback)?.id ?? '';
  if (kind === 'scatter') {
    spec.x = (numbers[0] ?? fallback)?.id ?? '';
    spec.y = (numbers.find((c) => c.id !== spec.x) ?? numbers[0])?.id ?? null;
  }
  return spec;
}

/** Changing the kind keeps every choice that still makes sense and replaces the rest. */
export function changeKind(table: Table, spec: ChartSpec, kind: ChartKind): ChartSpec {
  const start = startingSpec(table, kind, spec.id);
  const next: ChartSpec = { ...spec, kind };
  if (!columnsFor(table, kind, 'x').some((c) => c.id === spec.x)) next.x = start.x;
  if (kind === 'scatter' && (next.y === null || next.y === next.x)) next.y = start.y === next.x ? next.y : start.y;
  if (kind === 'pie' && !addsUp(spec.measure)) next.measure = next.y ? 'sum' : 'count';
  return next;
}

const MEASURE_WORDS: Record<Measure, string> = {
  count: 'Rows', sum: 'Total', mean: 'Average', median: 'Median', min: 'Lowest', max: 'Highest',
};

export function measureName(table: Table, spec: ChartSpec): string {
  if (spec.measure === 'count') return 'Rows';
  return `${MEASURE_WORDS[spec.measure]} ${lower(findColumn(table, spec.y)?.name ?? '')}`.trim();
}

/** "Duration" reads better mid-sentence as "duration", but "GST" must stay as it is. */
function lower(name: string): string {
  return /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
}

export function describeChart(table: Table, spec: ChartSpec): string {
  if (spec.title.trim() !== '') return spec.title.trim();
  const x = lower(findColumn(table, spec.x)?.name ?? 'column');
  const y = findColumn(table, spec.y)?.name ?? 'column';
  const split = hasSeries(table, spec) ? `, split by ${lower(findColumn(table, spec.series)!.name)}` : '';
  if (spec.kind === 'histogram') return `How ${x} is spread`;
  if (spec.kind === 'scatter') return `${y} against ${x}${split}`;
  return `${measureName(table, spec)} by ${x}${split}`;
}
