/**
 * A scene is a finished drawing described as data: rectangles, lines, dots and labels with
 * their places already worked out. It knows nothing about React or the browser, so tests can
 * ask "is the tallest bar the right height?" without opening one.
 */
import { BLANK, findColumn } from '../data/table.ts';
import type { Column, Table } from '../data/table.ts';
import { PLAIN, formatBucket, formatDate, formatNumber, formatTicks, shorten, styleOf, textWidth } from './format.ts';
import type { DateUnit, NumberStyle } from './format.ts';
import { OTHER, binValues, fillDates, groupRows, pickSeries } from './group.ts';
import type { Group, Series } from './group.ts';
import { countUnits, dateTicks, linear, niceAxis, unitThatFits } from './scale.ts';
import { addsUp, checkSpec, hasSeries, isStacked, measureName } from './spec.ts';
import type { ChartSpec } from './spec.ts';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Mark =
  /** `end` is the side the data grows towards. It is rounded; the side on the baseline is not. */
  | ({ shape: 'bar'; slot: number; end: 'up' | 'down' | 'left' | 'right' | 'none' } & Box)
  | { shape: 'line'; slot: number; runs: [number, number][][] }
  | { shape: 'dot'; slot: number; x: number; y: number }
  | { shape: 'slice'; slot: number; cx: number; cy: number; radius: number; from: number; to: number };

export interface Text {
  x: number;
  y: number;
  text: string;
  /** The whole label, when `text` had to be shortened. */
  full?: string;
  anchor: 'start' | 'middle' | 'end';
  role: 'tick' | 'title' | 'value';
}

export interface Tip {
  title: string;
  lines: { value: string; label: string; slot: number | null }[];
}

/** A place the pointer or the arrow keys can stop at, and what to say there. */
export interface Stop {
  x: number;
  y: number;
  tip: Tip;
  /** The area that counts as pointing at it. Without one, the nearest stop wins. */
  hit?: Box;
  slice?: { cx: number; cy: number; radius: number; from: number; to: number };
  /** The dots to show on lines while this stop is active. */
  dots?: { x: number; y: number; slot: number }[];
}

export interface Scene {
  width: number;
  height: number;
  plot: Box;
  grid: { x1: number; y1: number; x2: number; y2: number; baseline: boolean }[];
  marks: Mark[];
  texts: Text[];
  legend: { label: string; slot: number }[];
  stops: Stop[];
  /** How the pointer finds a stop. */
  pointing: 'area' | 'column' | 'nearest' | 'slice';
  /** Things a careful reader would want to know, such as rows that were left out. */
  notes: string[];
  /** The numbers behind the drawing. */
  numbers: { header: string[]; rows: string[][] };
  problem: string | null;
}

const MAX_BAR = 24;
const MAX_CATEGORIES = 20;
const MAX_NUMBER_BARS = 40;
const MAX_LINE_POINTS = 2000;
export const MAX_DOTS = 4000;
/** All eight palette colours are tellable apart side by side; only three are when scattered. */
const MAX_SERIES = 7;
const MAX_SCATTER_SERIES = 3;
const MAX_SLICES = 5;

const count = (n: number) => formatNumber(n);
const rowsWord = (n: number) => `${count(n)} ${n === 1 ? 'row' : 'rows'}`;

function blankScene(width: number, height: number): Scene {
  return {
    width, height, plot: { x: 0, y: 0, width, height }, grid: [], marks: [], texts: [], legend: [], stops: [],
    pointing: 'area', notes: [], numbers: { header: [], rows: [] }, problem: null,
  };
}

export function buildScene(table: Table, rows: Int32Array, spec: ChartSpec, width: number, height: number): Scene {
  const problem = checkSpec(table, spec);
  if (problem) return { ...blankScene(width, height), problem };
  if (rows.length === 0) {
    const reason = table.rowCount === 0 ? 'This table has no rows yet.' : 'No rows pass the filters. Change or remove one to see the chart.';
    return { ...blankScene(width, height), problem: reason };
  }
  switch (spec.kind) {
    case 'bar': return barScene(table, rows, spec, width, height);
    case 'line': return lineScene(table, rows, spec, width, height);
    case 'scatter': return scatterScene(table, rows, spec, width, height);
    case 'pie': return pieScene(table, rows, spec, width, height);
    case 'histogram': return histogramScene(table, rows, spec, width, height);
  }
}

/** The style for measured values. Counting rows has no unit, whatever is being counted. */
function measureStyle(table: Table, spec: ChartSpec): NumberStyle {
  return spec.measure === 'count' ? PLAIN : { ...styleOf(findColumn(table, spec.y)), isYear: false };
}

interface Split {
  series: Series[];
  seriesOf: ((row: number) => number) | null;
}

function splitOf(table: Table, spec: ChartSpec, most: number): Split {
  const column = findColumn(table, spec.series);
  if (!hasSeries(table, spec) || column?.type !== 'text') {
    return { series: [{ key: 0, label: measureName(table, spec), slot: 1 }], seriesOf: null };
  }
  const { series, slotOf } = pickSeries(column, table.rowCount, most);
  const blankSlot = slotOf.length - 1;
  return { series, seriesOf: (row) => slotOf[column.codes[row] === BLANK ? blankSlot : column.codes[row]] };
}

/** Drops series that no visible row belongs to. The ones left keep their colours. */
function usedSeries(split: Split, groups: Group[]): Split & { groups: Group[] } {
  const used = split.series.map((_, s) => groups.some((g) => g.rows[s] > 0));
  if (used.every(Boolean)) return { ...split, groups };
  const pick = <T>(list: T[]) => list.filter((_, s) => used[s]);
  return {
    series: pick(split.series),
    seriesOf: split.seriesOf,
    groups: groups.map((g) => ({ ...g, values: pick(g.values), rows: pick(g.rows) })),
  };
}

function skippedNote(skipped: number, column: Column): string[] {
  return skipped > 0 ? [`${rowsWord(skipped)} with no ${column.name} left out.`] : [];
}

/** The smallest and largest date or number among some rows. */
function rangeOf(values: Float64Array, rows: Int32Array): { min: number; max: number; filled: number } {
  let min = Infinity;
  let max = -Infinity;
  let filled = 0;
  for (let i = 0; i < rows.length; i++) {
    const v = values[rows[i]];
    if (Number.isNaN(v)) continue;
    filled++;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max, filled };
}

/** Uses the date unit that was asked for unless it would give more points than can be drawn. */
function chooseUnit(min: number, max: number, spec: ChartSpec, comfortable: number, most: number): { unit: DateUnit; notes: string[] } {
  if (spec.dateUnit === 'auto') return { unit: unitThatFits(min, max, comfortable), notes: [] };
  if (countUnits(min, max, spec.dateUnit) <= most) return { unit: spec.dateUnit, notes: [] };
  const unit = unitThatFits(min, max, most, spec.dateUnit);
  return { unit, notes: [`Grouped by ${unit}, because there are too many ${spec.dateUnit}s to fit.`] };
}

function valueRange(values: Iterable<number>): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (Number.isNaN(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo > hi ? [0, 0] : [lo, hi];
}

function numbersFor(by: string, split: Split, groups: Group[], style: NumberStyle): Scene['numbers'] {
  return {
    header: [by, ...split.series.map((s) => s.label)],
    rows: groups.map((g) => [g.label, ...g.values.map((v) => formatNumber(v, style))]),
  };
}

function tipFor(group: Group, split: Split, style: NumberStyle, spec: ChartSpec): Tip {
  const lines = split.series.flatMap((s, i) =>
    Number.isNaN(group.values[i]) || (split.seriesOf && group.rows[i] === 0)
      ? []
      : [{ value: formatNumber(group.values[i], style), label: s.label, slot: split.seriesOf ? s.slot : null }],
  );
  if (lines.length === 0) lines.push({ value: 'No rows', label: '', slot: null });
  if (!split.seriesOf && spec.measure !== 'count') lines.push({ value: count(group.rows[0]), label: group.rows[0] === 1 ? 'row' : 'rows', slot: null });
  return { title: group.label, lines };
}

const legendFor = (split: Split) => (split.seriesOf ? split.series.map(({ label, slot }) => ({ label, slot })) : []);

/** Lays out the value axis up the left side: ticks, gridlines and the title above them. */
function leftAxis(scene: Scene, lo: number, hi: number, style: NumberStyle, title: string, zero: boolean): (v: number) => number {
  const { plot } = scene;
  const bottom = plot.y + plot.height;
  const axis = niceAxis(lo, hi, Math.max(2, Math.floor(plot.height / 48)), zero);
  const labels = formatTicks(axis.ticks, style);
  const gutter = Math.ceil(Math.max(...labels.map((l) => textWidth(l)))) + 12;
  plot.x = gutter;
  plot.width = scene.width - gutter - 16;
  const y = linear(axis.min, axis.max, bottom, plot.y);
  axis.ticks.forEach((t, i) => {
    scene.grid.push({ x1: plot.x, y1: y(t), x2: plot.x + plot.width, y2: y(t), baseline: zero ? t === 0 : i === 0 });
    scene.texts.push({ x: plot.x - 8, y: y(t), text: labels[i], anchor: 'end', role: 'tick' });
  });
  scene.texts.push({ x: 0, y: 8, text: title, anchor: 'start', role: 'title' });
  return y;
}

function barScene(table: Table, rows: Int32Array, spec: ChartSpec, width: number, height: number): Scene {
  const by = findColumn(table, spec.x)!;
  const value = findColumn(table, spec.y);
  const scene = blankScene(width, height);
  const stacked = isStacked(table, spec);
  let split = splitOf(table, spec, MAX_SERIES);
  let dateUnit: DateUnit = 'day';

  if (by.type === 'date') {
    const { min, max, filled } = rangeOf(by.values, rows);
    if (filled === 0) return { ...scene, problem: `None of these rows has a ${by.name}.` };
    const perBar = stacked ? 1 : split.series.length;
    const most = Math.max(4, Math.floor((width - 80) / (4 * perBar + 2)));
    const chosen = chooseUnit(min, max, spec, Math.min(40, most), most);
    dateUnit = chosen.unit;
    scene.notes.push(...chosen.notes);
  }

  // First measure the whole groups, to put them in order and find the ones worth a bar.
  const request = { rows, by, value, measure: spec.measure, dateUnit };
  const whole = groupRows({ ...request, seriesOf: null, seriesCount: 1 });
  scene.notes.push(...skippedNote(whole.skipped, by));
  if (whole.groups.length === 0) return { ...scene, problem: `None of these rows has a ${by.name}.` };
  if (by.type === 'number' && whole.groups.length > MAX_NUMBER_BARS) {
    return { ...scene, problem: `${by.name} has ${count(whole.groups.length)} different values, too many for a bar each. Try a histogram.` };
  }
  const size = (g: Group) => (Number.isNaN(g.values[0]) ? -Infinity : g.values[0]);
  const ranked = whole.groups.toSorted((a, b) => size(b) - size(a) || a.label.localeCompare(b.label, 'en'));
  let keep: Set<number> | undefined;
  if (by.type === 'text' && ranked.length > MAX_CATEGORIES) {
    keep = new Set(ranked.slice(0, MAX_CATEGORIES - 1).map((g) => g.key));
    const rest = ranked.length - keep.size;
    scene.notes.push(`The ${keep.size} highest have their own bar. The other ${count(rest)} are measured together as Other.`);
  }

  let { groups } = groupRows({ ...request, keep, seriesOf: split.seriesOf, seriesCount: split.series.length });
  const place = new Map(ranked.map((g, i) => [g.key, i]));
  if (by.type === 'date') groups = fillDates(groups, dateUnit, addsUp(spec.measure), split.series.length);
  else if (by.type === 'number') groups.sort((a, b) => a.key - b.key);
  else if (spec.order === 'label') {
    groups.sort((a, b) => Number(a.key === OTHER) - Number(b.key === OTHER) || a.label.localeCompare(b.label, 'en', { numeric: true }));
  } else groups.sort((a, b) => (place.get(a.key) ?? Infinity) - (place.get(b.key) ?? Infinity));
  ({ groups, ...split } = usedSeries(split, groups));

  const style = measureStyle(table, spec);
  scene.legend = legendFor(split);
  scene.numbers = numbersFor(by.name, split, groups, style);
  const [lo, hi] = stacked
    ? valueRange(groups.flatMap((g) => [g.values.reduce((t, v) => t + Math.max(0, v || 0), 0), g.values.reduce((t, v) => t + Math.min(0, v || 0), 0)]))
    : valueRange(groups.flatMap((g) => g.values));

  // Columns read well until their labels stop fitting; then bars run across the page instead.
  const widest = Math.max(...groups.map((g) => textWidth(g.label)));
  const sideways = by.type === 'text' && widest + 8 > (width - 70) / groups.length;
  const bars = stacked ? 1 : split.series.length;
  if (sideways) layBarsAcross(scene, groups, split, lo, hi, style, spec, measureName(table, spec), stacked, bars);
  else layColumns(scene, groups, split, lo, hi, style, spec, measureName(table, spec), stacked, bars, by.type === 'date' ? dateUnit : null);
  return scene;
}

/** How thick each bar is when `bars` of them share a band, with a 2px gap between. */
function barSize(band: number, bars: number): number {
  return Math.max(1, Math.min(MAX_BAR, (band * 0.8 - 2 * (bars - 1)) / bars));
}

function layColumns(
  scene: Scene, groups: Group[], split: Split, lo: number, hi: number, style: NumberStyle, spec: ChartSpec,
  title: string, stacked: boolean, bars: number, dateUnit: DateUnit | null,
): void {
  const { plot } = scene;
  plot.y = 28;
  plot.height = scene.height - 28 - 26;
  const y = leftAxis(scene, lo, hi, style, title, true);
  const bottom = plot.y + plot.height;
  const band = plot.width / groups.length;
  const thick = barSize(band, bars);
  const cluster = thick * bars + 2 * (bars - 1);

  groups.forEach((group, g) => {
    const middle = plot.x + band * (g + 0.5);
    let up = 0;
    let down = 0;
    let top = y(0);
    group.values.forEach((v, s) => {
      if (Number.isNaN(v) || v === 0) return;
      const base = stacked ? (v > 0 ? up : down) : 0;
      const from = y(base);
      const to = y(base + v);
      if (v > 0) up = base + v;
      else down = base + v;
      const last = !stacked || group.values.slice(s + 1).every((w) => !(w * v > 0));
      const full = Math.abs(to - from);
      // The gap between stacked parts comes out of the part nearer the baseline.
      const size = Math.max(0.5, last ? full : full - 2);
      const x = stacked ? middle - thick / 2 : middle - cluster / 2 + s * (thick + 2);
      const end = v > 0 ? 'up' : 'down';
      scene.marks.push({ shape: 'bar', slot: split.series[s].slot, end: last ? end : 'none', x, y: v > 0 ? from - size : from, width: thick, height: size });
      top = Math.min(top, to);
    });
    scene.stops.push({
      x: middle, y: top, tip: tipFor(group, split, style, spec),
      hit: { x: plot.x + band * g, y: plot.y, width: band, height: plot.height },
    });
  });

  if (!split.seriesOf && band >= 44 && groups.every((g) => textWidth(formatNumber(g.values[0], style)) < band - 4)) {
    groups.forEach((group, g) => {
      const v = group.values[0];
      if (Number.isNaN(v)) return;
      scene.texts.push({ x: plot.x + band * (g + 0.5), y: y(v) + (v < 0 ? 12 : -9), text: formatNumber(v, style), anchor: 'middle', role: 'value' });
    });
  }

  const labels = groups.map((g, i) => (dateUnit ? shortBucket(g.key, dateUnit, i === 0 ? null : groups[i - 1].key) : g.label));
  const widest = Math.max(...labels.map((l) => textWidth(l)));
  const every = Math.max(1, Math.ceil((widest + 10) / band));
  labels.forEach((text, g) => {
    if (g % every !== 0) return;
    // When labels are skipped, the year has to be written out or it could go missing.
    const shown = dateUnit && every > 1 ? shortBucket(groups[g].key, dateUnit, g === 0 ? null : groups[g - every].key) : text;
    scene.texts.push({ x: plot.x + band * (g + 0.5), y: bottom + 16, text: shown, anchor: 'middle', role: 'tick' });
  });
}

/** A date label for an axis, with the year only where it differs from the label before. */
function shortBucket(key: number, unit: DateUnit, previous: number | null): string {
  const long = unit === 'week' ? formatDate(key) : formatBucket(key, unit);
  if (unit === 'year' || previous === null) return long;
  return new Date(previous).getUTCFullYear() === new Date(key).getUTCFullYear() ? long.replace(/ \d+$/, '') : long;
}

function layBarsAcross(
  scene: Scene, groups: Group[], split: Split, lo: number, hi: number, style: NumberStyle, spec: ChartSpec,
  title: string, stacked: boolean, bars: number,
): void {
  const { plot } = scene;
  // Each band needs room for its label, so a long list makes the chart taller.
  const band = Math.max(24, bars * 8 + (bars - 1) * 2 + 8, (scene.height - 52) / groups.length);
  const gutter = Math.min(scene.width * 0.36, Math.max(...groups.map((g) => textWidth(g.label))) + 4) + 10;
  const valueRoom = Math.max(...groups.map((g) => textWidth(formatNumber(g.values[0], style)))) + 14;
  // Very long values would squeeze out the bars. The axis and the tooltip still carry them.
  const showValues = !split.seriesOf && valueRoom * (lo < 0 ? 2 : 1) < scene.width * 0.35;
  const labelRoom = showValues ? valueRoom : 16;
  plot.x = gutter;
  plot.y = 28;
  plot.width = Math.max(40, scene.width - gutter - labelRoom - (lo < 0 ? labelRoom : 0));
  if (lo < 0) plot.x += labelRoom;
  plot.height = band * groups.length;
  scene.height = plot.y + plot.height + 24;
  const bottom = plot.y + plot.height;

  const axis = niceAxis(lo, hi, Math.max(2, Math.floor(plot.width / 80)), true);
  const x = linear(axis.min, axis.max, plot.x, plot.x + plot.width);
  const labels = formatTicks(axis.ticks, style);
  axis.ticks.forEach((t, i) => {
    scene.grid.push({ x1: x(t), y1: plot.y, x2: x(t), y2: bottom, baseline: t === 0 });
    scene.texts.push({ x: x(t), y: bottom + 16, text: labels[i], anchor: 'middle', role: 'tick' });
  });
  scene.texts.push({ x: 0, y: 8, text: title, anchor: 'start', role: 'title' });

  const thick = barSize(band, bars);
  const cluster = thick * bars + 2 * (bars - 1);
  groups.forEach((group, g) => {
    const middle = plot.y + band * (g + 0.5);
    let right = 0;
    let left = 0;
    group.values.forEach((v, s) => {
      if (Number.isNaN(v) || v === 0) return;
      const base = stacked ? (v > 0 ? right : left) : 0;
      const from = x(base);
      const to = x(base + v);
      if (v > 0) right = base + v;
      else left = base + v;
      const last = !stacked || group.values.slice(s + 1).every((w) => !(w * v > 0));
      const size = Math.max(0.5, Math.abs(to - from) - (last ? 0 : 2));
      const y = stacked ? middle - thick / 2 : middle - cluster / 2 + s * (thick + 2);
      const end = v > 0 ? 'right' : 'left';
      scene.marks.push({ shape: 'bar', slot: split.series[s].slot, end: last ? end : 'none', x: v > 0 ? from : from - size, y, width: size, height: thick });
    });
    const room = gutter - 10;
    const text = shorten(group.label, room);
    scene.texts.push({ x: room, y: middle, text, full: text === group.label ? undefined : group.label, anchor: 'end', role: 'tick' });
    const v = group.values[0];
    if (showValues && !Number.isNaN(v)) {
      scene.texts.push({ x: x(v) + (v < 0 ? -6 : 6), y: middle, text: formatNumber(v, style), anchor: v < 0 ? 'end' : 'start', role: 'value' });
    }
    const far = valueRange(stacked ? [right] : group.values)[1];
    scene.stops.push({
      x: x(Math.max(0, far)), y: middle, tip: tipFor(group, split, style, spec),
      hit: { x: 0, y: plot.y + band * g, width: scene.width, height: band },
    });
  });
}

function lineScene(table: Table, rows: Int32Array, spec: ChartSpec, width: number, height: number): Scene {
  const by = findColumn(table, spec.x)!;
  const scene = blankScene(width, height);
  if (by.type === 'text') return { ...scene, problem: `${by.name} is text.` };
  scene.pointing = 'column';
  let split = splitOf(table, spec, MAX_SERIES);
  const { min, max, filled } = rangeOf(by.values, rows);
  if (filled === 0) return { ...scene, problem: `None of these rows has a ${by.name}.` };

  let dateUnit: DateUnit = 'day';
  if (by.type === 'date') {
    const chosen = chooseUnit(min, max, spec, 130, MAX_LINE_POINTS);
    dateUnit = chosen.unit;
    scene.notes.push(...chosen.notes);
  }
  const grouped = groupRows({
    rows, by, value: findColumn(table, spec.y), measure: spec.measure, dateUnit,
    seriesOf: split.seriesOf, seriesCount: split.series.length,
  });
  scene.notes.push(...skippedNote(grouped.skipped, by));
  if (by.type === 'number' && grouped.groups.length > MAX_LINE_POINTS) {
    return { ...scene, problem: `${by.name} has ${count(grouped.groups.length)} different values, too many for a line. Try a scatter chart.` };
  }
  let groups = by.type === 'date'
    ? fillDates(grouped.groups, dateUnit, addsUp(spec.measure), split.series.length)
    : grouped.groups.sort((a, b) => a.key - b.key);
  ({ groups, ...split } = usedSeries(split, groups));

  const style = measureStyle(table, spec);
  scene.legend = legendFor(split);
  scene.numbers = numbersFor(by.name, split, groups, style);
  const [lo, hi] = valueRange(groups.flatMap((g) => g.values));
  const { plot } = scene;
  plot.y = 28;
  plot.height = height - 28 - 26;
  // A line shows change, so it may start above zero; totals and counts still start at zero.
  const y = leftAxis(scene, lo, hi, style, measureName(table, spec), addsUp(spec.measure));
  const first = groups[0].key;
  const last = groups[groups.length - 1].key;
  const x = first === last ? () => plot.x + plot.width / 2 : linear(first, last, plot.x + 6, plot.x + plot.width - 6);
  bottomTicks(scene, by, first, last, x);

  split.series.forEach((s, i) => {
    const runs: [number, number][][] = [];
    let run: [number, number][] = [];
    for (const g of groups) {
      const v = g.values[i];
      // Between numbers there is nothing to fill in, so the line passes over other series' values.
      if (Number.isNaN(v)) {
        if (by.type === 'date' && run.length > 0) runs.push(run);
        if (by.type === 'date') run = [];
      } else run.push([x(g.key), y(v)]);
    }
    if (run.length > 0) runs.push(run);
    scene.marks.push({ shape: 'line', slot: s.slot, runs });
    // A value with a gap on both sides has no line to show it.
    for (const r of runs) if (r.length === 1) scene.marks.push({ shape: 'dot', slot: s.slot, x: r[0][0], y: r[0][1] });
  });
  for (const g of groups) {
    const dots = split.series.flatMap((s, i) => (Number.isNaN(g.values[i]) ? [] : [{ x: x(g.key), y: y(g.values[i]), slot: s.slot }]));
    const top = dots.length > 0 ? Math.min(...dots.map((d) => d.y)) : plot.y + plot.height / 2;
    const tip = tipFor(g, split, style, spec);
    scene.stops.push({ x: x(g.key), y: top, tip, dots });
  }
  return scene;
}

/** Ticks along the bottom for dates or numbers. */
function bottomTicks(scene: Scene, column: Column, min: number, max: number, x: (v: number) => number, ticks?: number[]): void {
  const { plot } = scene;
  const at = plot.y + plot.height + 16;
  const marks = column.type === 'date'
    ? dateTicks(min, max, Math.max(2, Math.floor(plot.width / 84)))
    : labelled(ticks ?? niceAxis(min, max, Math.max(2, Math.floor(plot.width / 80)), false).ticks, styleOf(column));
  for (const tick of marks) {
    if (tick.at < min || tick.at > max) continue;
    const half = textWidth(tick.label) / 2;
    // Keep the first and last labels inside the drawing.
    const place = Math.max(half, Math.min(scene.width - half, x(tick.at)));
    scene.texts.push({ x: place, y: at, text: tick.label, anchor: 'middle', role: 'tick' });
  }
}

function labelled(ticks: number[], style: NumberStyle): { at: number; label: string }[] {
  const whole = style.isYear ? ticks.filter(Number.isInteger) : ticks;
  const labels = formatTicks(whole, style);
  return whole.map((at, i) => ({ at, label: labels[i] }));
}

function scatterScene(table: Table, rows: Int32Array, spec: ChartSpec, width: number, height: number): Scene {
  const across = findColumn(table, spec.x)!;
  const up = findColumn(table, spec.y)!;
  const scene = blankScene(width, height);
  if (across.type === 'text' || up.type !== 'number') return { ...scene, problem: 'A scatter chart needs two number columns.' };
  scene.pointing = 'nearest';
  const split = splitOf(table, spec, MAX_SCATTER_SERIES);

  const usable = rows.filter((row) => !Number.isNaN(across.values[row]) && !Number.isNaN(up.values[row]));
  const missing = rows.length - usable.length;
  if (missing > 0) scene.notes.push(`${rowsWord(missing)} with no ${across.name} or no ${up.name} left out.`);
  if (usable.length === 0) return { ...scene, problem: `No row has both ${across.name} and ${up.name}.` };

  // Too many dots would freeze the page, so a large table shows an even spread of its rows.
  const shown = Math.min(usable.length, MAX_DOTS);
  const drawn = Int32Array.from({ length: shown }, (_, i) => usable[Math.floor((i * usable.length) / shown)]);
  if (shown < usable.length) scene.notes.push(`Showing ${count(shown)} of ${count(usable.length)} rows, spread evenly through the table.`);

  // The axes cover every row, including the ones not drawn.
  const xs = rangeOf(across.values, usable);
  const ys = rangeOf(up.values, usable);
  const { plot } = scene;
  plot.y = 28;
  plot.height = height - 28 - 44;
  const y = leftAxis(scene, ys.min, ys.max, styleOf(up), up.name, false);
  let axis = { min: xs.min, max: xs.max, ticks: [] as number[] };
  if (across.type === 'number') axis = niceAxis(xs.min, xs.max, Math.max(2, Math.floor(plot.width / 80)), false);
  const x = axis.min === axis.max ? () => plot.x + plot.width / 2 : linear(axis.min, axis.max, plot.x + 6, plot.x + plot.width - 6);
  bottomTicks(scene, across, axis.min, axis.max, x, axis.ticks);
  scene.texts.push({ x: plot.x + plot.width, y: height - 8, text: across.name, anchor: 'end', role: 'title' });

  const used = new Set<number>();
  const seriesColumn = split.seriesOf ? findColumn(table, spec.series) : undefined;
  scene.numbers.header = ['Row', across.name, up.name, ...(seriesColumn ? [seriesColumn.name] : [])];
  for (const row of drawn) {
    const s = split.seriesOf ? split.seriesOf(row) : 0;
    const slot = split.series[s].slot;
    used.add(s);
    const dot = { x: x(across.values[row]), y: y(up.values[row]) };
    const acrossText = across.type === 'date' ? formatDate(across.values[row], across.hasTime) : formatNumber(across.values[row], styleOf(across));
    const upText = formatNumber(up.values[row], styleOf(up));
    const label = seriesColumn ? seriesColumn.raw[row].trim() || '(blank)' : '';
    scene.marks.push({ shape: 'dot', slot, ...dot });
    scene.stops.push({
      ...dot,
      tip: {
        title: `Row ${count(row + 1)}`,
        lines: [
          { value: acrossText, label: across.name, slot: null },
          { value: upText, label: up.name, slot: null },
          ...(seriesColumn ? [{ value: label, label: seriesColumn.name, slot }] : []),
        ],
      },
    });
    scene.numbers.rows.push([String(row + 1), acrossText, upText, ...(seriesColumn ? [label] : [])]);
  }
  scene.legend = legendFor({ ...split, series: split.series.filter((_, s) => used.has(s)) });
  return scene;
}

function pieScene(table: Table, rows: Int32Array, spec: ChartSpec, width: number, height: number): Scene {
  const by = findColumn(table, spec.x)!;
  const scene = blankScene(width, height);
  if (by.type !== 'text') return { ...scene, problem: `${by.name} is not text.` };
  scene.pointing = 'slice';
  // Slices and their colours are chosen from the whole table, so filtering never repaints them.
  const { series, slotOf } = pickSeries(by, table.rowCount, MAX_SLICES);
  const { groups } = groupRows({
    rows: rows, by, value: findColumn(table, spec.y), measure: spec.measure, dateUnit: 'day', seriesOf: null, seriesCount: 1,
  });
  const parts = series.map((s) => ({ ...s, value: 0, rows: 0 }));
  for (const g of groups) {
    const part = parts[slotOf[g.key === BLANK ? slotOf.length - 1 : g.key]];
    if (g.values[0] < 0) return { ...scene, problem: `${g.label} adds up to less than zero, and a slice cannot be negative. Try a bar chart.` };
    part.value += g.values[0] || 0;
    part.rows += g.rows[0];
  }
  const total = parts.reduce((t, p) => t + p.value, 0);
  if (total === 0) return { ...scene, problem: 'Everything here adds up to zero, so there is nothing to divide.' };

  const style = measureStyle(table, spec);
  const share = (v: number) => {
    const percent = (v / total) * 100;
    return percent > 0 && percent < 0.1 ? 'under 0.1%' : `${formatNumber(Math.round(percent * 10) / 10)}%`;
  };
  const slices = parts.filter((p) => p.value > 0);
  scene.numbers = {
    header: [by.name, measureName(table, spec), 'Share'],
    rows: slices.map((p) => [p.label, formatNumber(p.value, style), share(p.value)]),
  };
  const radius = Math.min(height / 2 - 12, width * 0.24);
  const cx = Math.max(radius + 12, width * 0.3);
  const cy = height / 2;
  scene.plot = { x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2 };

  // Names sit in a list beside the pie, where they always fit, with their colour next to them.
  const listX = cx + radius + 36;
  const gap = Math.min(28, (height - 24) / slices.length);
  let angle = 0;
  slices.forEach((p, i) => {
    const from = angle;
    angle += (p.value / total) * Math.PI * 2;
    const slice = { cx, cy, radius, from, to: angle };
    scene.marks.push({ shape: 'slice', slot: p.slot, ...slice });
    const middle = (from + angle) / 2;
    const at = { x: cx + Math.sin(middle) * radius * 0.7, y: cy - Math.cos(middle) * radius * 0.7 };
    scene.stops.push({
      ...at, slice,
      tip: {
        title: p.label,
        lines: [
          { value: formatNumber(p.value, style), label: measureName(table, spec), slot: p.slot },
          { value: share(p.value), label: 'of the whole', slot: null },
        ],
      },
    });
    const y = cy + (i - (slices.length - 1) / 2) * gap;
    const room = width - listX - 58;
    const text = shorten(p.label, room);
    scene.marks.push({ shape: 'bar', slot: p.slot, end: 'none', x: listX - 18, y: y - 5, width: 10, height: 10 });
    scene.texts.push({ x: listX, y, text, full: text === p.label ? undefined : p.label, anchor: 'start', role: 'tick' });
    scene.texts.push({ x: width - 4, y, text: share(p.value), anchor: 'end', role: 'value' });
  });
  return scene;
}

function histogramScene(table: Table, rows: Int32Array, spec: ChartSpec, width: number, height: number): Scene {
  const by = findColumn(table, spec.x)!;
  const scene = blankScene(width, height);
  if (by.type !== 'number') return { ...scene, problem: `${by.name} is not a number column.` };
  const values = new Float64Array(rows.length);
  let n = 0;
  for (const row of rows) if (!Number.isNaN(by.values[row])) values[n++] = by.values[row];
  if (n === 0) return { ...scene, problem: `None of these rows has a ${by.name}.` };
  scene.notes.push(...skippedNote(rows.length - n, by));

  const bins = binValues(values.subarray(0, n), spec.bins);
  const style = styleOf(by);
  const name = (from: number, to: number) => (from === to ? formatNumber(from, style) : `${formatNumber(from, style)} to ${formatNumber(to, style)}`);
  scene.numbers = { header: [by.name, 'Rows'], rows: bins.map((b) => [name(b.from, b.to), count(b.count)]) };

  const { plot } = scene;
  plot.y = 28;
  plot.height = height - 28 - 44;
  const y = leftAxis(scene, 0, Math.max(...bins.map((b) => b.count)), PLAIN, 'Rows', true);
  const lo = bins[0].from;
  const hi = bins[bins.length - 1].to;
  const single = lo === hi;
  const x = single ? () => plot.x + plot.width / 2 : linear(lo, hi, plot.x, plot.x + plot.width);
  bins.forEach((b) => {
    // Bins touch, because the values they cover do. Only the usual 2px gap separates them.
    const from = single ? x(lo) - MAX_BAR / 2 : x(b.from);
    const wide = single ? MAX_BAR : x(b.to) - from;
    const size = y(0) - y(b.count);
    if (b.count > 0) scene.marks.push({ shape: 'bar', slot: 1, end: 'up', x: from + 1, y: y(0) - Math.max(0.5, size), width: Math.max(1, wide - 2), height: Math.max(0.5, size) });
    scene.stops.push({
      x: from + wide / 2, y: y(b.count),
      tip: { title: name(b.from, b.to), lines: [{ value: count(b.count), label: b.count === 1 ? 'row' : 'rows', slot: null }] },
      hit: { x: from, y: plot.y, width: wide, height: plot.height },
    });
  });
  if (single) scene.texts.push({ x: x(lo), y: plot.y + plot.height + 16, text: formatNumber(lo, style), anchor: 'middle', role: 'tick' });
  else {
    const edges = [...bins.map((b) => b.from), hi];
    const widest = Math.max(...formatTicks(edges, style).map((l) => textWidth(l)));
    const every = Math.max(1, Math.ceil((widest + 14) / (plot.width / bins.length)));
    const shown = edges.filter((_, i) => i % every === 0);
    const labels = formatTicks(edges, style);
    shown.forEach((edge, i) => {
      scene.texts.push({ x: x(edge), y: plot.y + plot.height + 16, text: labels[i * every], anchor: 'middle', role: 'tick' });
    });
  }
  scene.texts.push({ x: plot.x + plot.width, y: height - 8, text: by.name, anchor: 'end', role: 'title' });
  return scene;
}

/** Finds what the pointer is on, or -1. The area that counts is always larger than the mark. */
export function findStop(scene: Scene, x: number, y: number): number {
  const { stops, plot } = scene;
  if (scene.pointing === 'area') {
    return stops.findIndex(({ hit }) => hit && x >= hit.x && x < hit.x + hit.width && y >= hit.y && y < hit.y + hit.height);
  }
  if (scene.pointing === 'slice') {
    return stops.findIndex(({ slice }) => {
      if (!slice) return false;
      const dx = x - slice.cx;
      const dy = y - slice.cy;
      if (dx * dx + dy * dy > slice.radius * slice.radius) return false;
      const angle = (Math.atan2(dx, -dy) + Math.PI * 2) % (Math.PI * 2);
      return angle >= slice.from && angle < slice.to;
    });
  }
  if (scene.pointing === 'column') {
    if (x < plot.x - 12 || x > plot.x + plot.width + 12 || y < plot.y - 12 || y > plot.y + plot.height + 12) return -1;
  }
  const reach = scene.pointing === 'column' ? Infinity : 20 * 20;
  let best = -1;
  let nearest = reach;
  stops.forEach((stop, i) => {
    const dx = stop.x - x;
    const dy = scene.pointing === 'column' ? 0 : stop.y - y;
    const distance = dx * dx + dy * dy;
    if (distance < nearest) {
      nearest = distance;
      best = i;
    }
  });
  return best;
}
