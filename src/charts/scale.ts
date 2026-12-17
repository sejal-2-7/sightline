/** Axes: round tick values, calendar ticks, and turning values into pixels. */
import type { DateUnit } from './format.ts';
import { formatBucket, formatDate } from './format.ts';

/** The round step (1, 2 or 5 times a power of ten) that splits a span into about `count`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0)) return 1;
  const rough = span / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const ratio = rough / power;
  return (ratio <= 1.0000001 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power;
}

/** `step * i` without the dust: 0.1 * 3 comes out as 0.3. */
export function multiple(step: number, i: number): number {
  const digits = Math.max(0, Math.min(20, 1 - Math.floor(Math.log10(step) + 1e-9)));
  return Number((step * i).toFixed(digits));
}

export interface Axis {
  min: number;
  max: number;
  ticks: number[];
}

/** An axis that starts and ends on a tick and covers every value. */
export function niceAxis(min: number, max: number, count: number, includeZero: boolean): Axis {
  let lo = includeZero ? Math.min(0, min) : min;
  let hi = includeZero ? Math.max(0, max) : max;
  if (lo === hi) {
    const room = lo === 0 ? 1 : Math.abs(lo) * 0.1;
    if (!includeZero) lo -= room;
    hi += room;
  }
  const step = niceStep(hi - lo, count);
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) ticks.push(multiple(step, i));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

export function linear(min: number, max: number, from: number, to: number): (value: number) => number {
  const k = max === min ? 0 : (to - from) / (max - min);
  return (value) => from + (value - min) * k;
}

const DAY = 86_400_000;

/** The start of the day, week (Monday), month, quarter or year that a moment falls in. */
export function startOf(ms: number, unit: DateUnit): number {
  const days = Math.floor(ms / DAY);
  if (unit === 'day') return days * DAY;
  // 1 January 1970 was a Thursday, three days after a Monday.
  if (unit === 'week') return (days - ((((days + 3) % 7) + 7) % 7)) * DAY;
  const d = new Date(ms);
  const month = unit === 'year' ? 0 : unit === 'quarter' ? Math.floor(d.getUTCMonth() / 3) * 3 : d.getUTCMonth();
  return utc(d.getUTCFullYear(), month);
}

function utc(year: number, month: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month, 1);
  return d.getTime();
}

/** The start of the next day, week, month, quarter or year. `start` must be a start itself. */
export function nextOf(start: number, unit: DateUnit, steps = 1): number {
  if (unit === 'day') return start + DAY * steps;
  if (unit === 'week') return start + DAY * 7 * steps;
  const d = new Date(start);
  const months = { month: 1, quarter: 3, year: 12 }[unit] * steps;
  return utc(d.getUTCFullYear(), d.getUTCMonth() + months);
}

const DAYS_IN: Record<DateUnit, number> = { day: 1, week: 7, month: 30.44, quarter: 91.3, year: 365.25 };

/** About how many units there are between two moments, counting both ends. */
export function countUnits(min: number, max: number, unit: DateUnit): number {
  return Math.floor((max - min) / DAY / DAYS_IN[unit]) + 1;
}

const UNITS: readonly DateUnit[] = ['day', 'week', 'month', 'quarter', 'year'];

/** The finest unit, no finer than `from`, that keeps the number of points to `most`. */
export function unitThatFits(min: number, max: number, most: number, from: DateUnit = 'day'): DateUnit {
  const allowed = UNITS.slice(UNITS.indexOf(from));
  return allowed.find((unit) => countUnits(min, max, unit) <= most) ?? 'year';
}

export interface DateTick {
  at: number;
  label: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Ticks on calendar boundaries. The year is written only where it changes. */
export function dateTicks(min: number, max: number, count: number): DateTick[] {
  if (max - min < DAY * 2 && max > min) {
    const hours = [1, 2, 3, 6, 12, 24].find((h) => (max - min) / (h * 3_600_000) <= count) ?? 24;
    const step = hours * 3_600_000;
    const ticks: DateTick[] = [];
    for (let at = Math.ceil(min / step) * step; at <= max; at += step) {
      const d = new Date(at);
      const midnight = at % DAY === 0;
      ticks.push({ at, label: midnight ? formatDate(at).replace(/ \d+$/, '') : `${pad(d.getUTCHours())}:00` });
    }
    return ticks;
  }
  const choices: [DateUnit, number][] = [
    ['day', 1], ['day', 2], ['week', 1], ['week', 2], ['month', 1], ['month', 2],
    ['quarter', 1], ['quarter', 2], ['year', 1], ['year', 2], ['year', 5],
  ];
  for (let k = 10; k <= 100_000; k *= 10) choices.push(['year', k], ['year', 2 * k], ['year', 5 * k]);
  const [unit, steps] = choices.find(([u, s]) => countUnits(min, max, u) / s <= count) ?? ['year', 1_000_000];

  let at = startOf(min, unit);
  if (unit === 'year') at = utc(Math.floor(new Date(at).getUTCFullYear() / steps) * steps, 0);
  else if (steps === 2 && (unit === 'month' || unit === 'quarter')) at = startOf(at, 'year');
  const ticks: DateTick[] = [];
  let year: number | null = null;
  for (; at <= max; at = nextOf(at, unit, steps)) {
    if (at < min) continue;
    const thisYear = new Date(at).getUTCFullYear();
    const long = unit === 'week' ? formatDate(at) : formatBucket(at, unit);
    ticks.push({ at, label: thisYear === year && unit !== 'year' ? long.replace(/ \d+$/, '') : long });
    year = thisYear;
  }
  return ticks;
}
