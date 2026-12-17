/**
 * Sorting rows into groups and measuring each one.
 *
 * Everything here reads whole columns and starts from nothing each time, which is simple to
 * trust and fine up to some tens of thousands of rows. `npm run bench` shows where it stops
 * being fine.
 */
import { BLANK } from '../data/table.ts';
import type { Column, TextColumn } from '../data/table.ts';
import { formatBucket, formatNumber, styleOf } from './format.ts';
import type { DateUnit } from './format.ts';
import { multiple, niceStep, nextOf, startOf } from './scale.ts';
import type { Measure } from './spec.ts';

/** The key of the group that gathers the smaller categories. Real text codes are never below -1. */
export const OTHER = -2;

/** Collects the rows of one group. Only the median needs to hold on to every value. */
export class Tally {
  rows = 0;
  filled = 0;
  private total = 0;
  private lowest = Infinity;
  private highest = -Infinity;
  private kept: number[] = [];
  private readonly keep: boolean;

  constructor(measure: Measure) {
    this.keep = measure === 'median';
  }

  add(value: number): void {
    this.rows++;
    if (Number.isNaN(value)) return;
    this.filled++;
    this.total += value;
    if (value < this.lowest) this.lowest = value;
    if (value > this.highest) this.highest = value;
    if (this.keep) this.kept.push(value);
  }

  /** NaN when the group has no values to measure, which is not the same as zero. */
  result(measure: Measure): number {
    if (measure === 'count') return this.rows;
    if (this.filled === 0) return NaN;
    switch (measure) {
      case 'sum': return this.total;
      case 'mean': return this.total / this.filled;
      case 'min': return this.lowest;
      case 'max': return this.highest;
      case 'median': {
        const sorted = Float64Array.from(this.kept).sort();
        const middle = sorted.length >> 1;
        return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      }
    }
  }
}

export interface Group {
  key: number;
  label: string;
  /** One result per series, or a single result when there is no split. NaN where there is none. */
  values: number[];
  /** How many rows went into each result. */
  rows: number[];
}

export interface Series {
  key: number;
  label: string;
  /** Which palette colour it has. `OTHER_SLOT` is the neutral grey. */
  slot: number;
}

export const OTHER_SLOT = 0;

/**
 * Chooses which categories get their own colour, always from the whole table. Filtering must
 * not change who is blue: someone who has learned "Hilltop is blue" would be misled.
 */
export function pickSeries(column: TextColumn, rowCount: number, most: number): { series: Series[]; slotOf: Int32Array } {
  const counts = new Float64Array(column.labels.length);
  let blanks = 0;
  for (let row = 0; row < rowCount; row++) {
    if (column.codes[row] === BLANK) blanks++;
    else counts[column.codes[row]]++;
  }
  // setCell can leave a label behind that no row uses any more, so skip the empty ones.
  const ranked = [...counts.keys()].filter((code) => counts[code] > 0).sort((a, b) => counts[b] - counts[a] || a - b);
  const named = ranked.slice(0, most);
  const series: Series[] = named.map((code, i) => ({ key: code, label: column.labels[code], slot: i + 1 }));
  /** Position in `series` for each label code; the last entry is for blanks. */
  const slotOf = new Int32Array(column.labels.length + 1).fill(series.length);
  named.forEach((code, i) => (slotOf[code] = i));
  if (ranked.length === most + 1 && blanks === 0) {
    // "Other" for a single category would only hide its name.
    series.push({ key: ranked[most], label: column.labels[ranked[most]], slot: OTHER_SLOT });
  } else if (ranked.length > most || blanks > 0) {
    const label = ranked.length > most ? `Other (${ranked.length - most + (blanks > 0 ? 1 : 0)})` : '(blank)';
    series.push({ key: OTHER, label, slot: OTHER_SLOT });
  }
  return { series, slotOf };
}

export interface GroupRequest {
  rows: Int32Array;
  by: Column;
  value: Column | undefined;
  measure: Measure;
  dateUnit: DateUnit;
  /** For each row, its position in the series list. */
  seriesOf: ((row: number) => number) | null;
  seriesCount: number;
  /** Text groups not in this set are measured together as "Other". */
  keep?: ReadonlySet<number>;
}

/** Groups rows by a text label, by a distinct number, or by a stretch of the calendar. */
export function groupRows(request: GroupRequest): { groups: Group[]; skipped: number } {
  const { rows, by, value, measure, dateUnit, seriesOf, seriesCount, keep } = request;
  const values = value?.type === 'number' ? value.values : null;
  const tallies = new Map<number, (Tally | undefined)[]>();
  let skipped = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let key: number;
    if (by.type === 'text') {
      key = by.codes[row];
      if (keep && !keep.has(key)) key = OTHER;
    } else {
      key = by.values[row];
      if (Number.isNaN(key)) {
        skipped++;
        continue;
      }
      if (by.type === 'date') key = startOf(key, dateUnit);
    }
    let group = tallies.get(key);
    if (!group) tallies.set(key, (group = new Array<Tally | undefined>(seriesCount).fill(undefined)));
    const s = seriesOf ? seriesOf(row) : 0;
    (group[s] ??= new Tally(measure)).add(values ? values[row] : 0);
  }

  const groups: Group[] = [];
  for (const [key, group] of tallies) {
    groups.push({
      key,
      label: keyLabel(by, key, dateUnit),
      values: group.map((t) => t?.result(measure) ?? NaN),
      rows: group.map((t) => t?.rows ?? 0),
    });
  }
  return { groups, skipped };
}

function keyLabel(by: Column, key: number, dateUnit: DateUnit): string {
  if (by.type === 'text') return key === OTHER ? 'Other' : key === BLANK ? '(blank)' : by.labels[key];
  return by.type === 'date' ? formatBucket(key, dateUnit) : formatNumber(key, styleOf(by));
}

/**
 * Puts date groups in order and adds the ones nobody has rows for. An empty month has a count
 * and a total of zero, but no average, so for the other measures it stays a gap.
 */
export function fillDates(groups: Group[], unit: DateUnit, zero: boolean, seriesCount: number): Group[] {
  if (groups.length === 0) return groups;
  const sorted = groups.toSorted((a, b) => a.key - b.key);
  const filled: Group[] = [];
  let next = 0;
  const last = sorted[sorted.length - 1].key;
  for (let at = sorted[0].key; at <= last; at = nextOf(at, unit)) {
    const group = sorted[next]?.key === at ? sorted[next++] : null;
    filled.push({
      key: at,
      label: group?.label ?? formatBucket(at, unit),
      values: Array.from({ length: seriesCount }, (_, s) => {
        if (group && group.rows[s] > 0) return group.values[s];
        return zero ? 0 : NaN;
      }),
      rows: group?.rows ?? new Array<number>(seriesCount).fill(0),
    });
  }
  return filled;
}

export interface Bin {
  from: number;
  to: number;
  count: number;
}

/**
 * Splits numbers into equal, round-edged bins. Each bin holds `from <= value < to`, except the
 * last, which also holds its own end.
 */
export function binValues(values: Float64Array, bins: number | 'auto'): Bin[] {
  if (values.length === 0) return [];
  const sorted = values.slice().sort();
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  if (lo === hi) return [{ from: lo, to: lo, count: sorted.length }];

  let wanted: number;
  if (bins === 'auto') {
    // Freedman–Diaconis: the width follows the middle half, so a few outliers do not flatten it.
    const at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))];
    const width = (2 * (at(0.75) - at(0.25))) / Math.cbrt(sorted.length);
    wanted = width > 0 ? Math.min(40, Math.max(5, (hi - lo) / width)) : 12;
  } else wanted = bins;

  let step = niceStep(hi - lo, wanted);
  // Whole numbers in bins narrower than one would leave every other bar empty.
  if (step < 1 && sorted.every(Number.isInteger)) step = 1;
  const first = Math.floor(lo / step + 1e-9);
  const result: Bin[] = [];
  let i = 0;
  for (let b = first; i < sorted.length; b++) {
    const from = multiple(step, b);
    const to = multiple(step, b + 1);
    const isLast = to >= hi;
    const start = i;
    while (i < sorted.length && (isLast || sorted[i] < to)) i++;
    result.push({ from, to, count: i - start });
  }
  return result;
}
