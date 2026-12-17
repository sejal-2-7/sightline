/** Numbers, dates and labels as people read them. */
import type { Column } from '../data/table.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface NumberStyle {
  unit: string;
  isYear: boolean;
}

export const PLAIN: NumberStyle = { unit: '', isYear: false };

export function styleOf(column: Column | undefined): NumberStyle {
  return column?.type === 'number' ? { unit: column.unit, isYear: column.isYear } : PLAIN;
}

const fullFormats = new Map<number, Intl.NumberFormat>();
function full(digits: number): Intl.NumberFormat {
  let format = fullFormats.get(digits);
  if (!format) fullFormats.set(digits, (format = new Intl.NumberFormat('en-US', { maximumFractionDigits: digits })));
  return format;
}

const fixedFormats = new Map<number, Intl.NumberFormat>();
function fixed(digits: number): Intl.NumberFormat {
  let format = fixedFormats.get(digits);
  if (!format) fixedFormats.set(digits, (format = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return format;
}

function withUnit(text: string, { unit }: NumberStyle): string {
  if (unit === '') return text;
  if (unit === '%') return text + '%';
  return text.startsWith('-') ? `-${unit}${text.slice(1)}` : unit + text;
}

/** A value to be read exactly: 1,284.5 rather than 1.3K. */
export function formatNumber(value: number, style: NumberStyle = PLAIN): string {
  if (Number.isNaN(value)) return '–';
  if (style.isYear) return String(Math.round(value * 100) / 100);
  const size = Math.abs(value);
  // Small values keep three figures that mean something; big ones do not need decimals.
  const money = style.unit !== '' && style.unit !== '%';
  if (money && size >= 0.01) return withUnit((Number.isInteger(Math.round(size * 100) / 100) ? full(0) : fixed(2)).format(value), style);
  const digits = size === 0 || size >= 1000 ? 2 : size >= 1 ? 3 : Math.min(12, 2 - Math.floor(Math.log10(size)));
  const text = full(digits).format(value);
  return withUnit(text === '-0' ? '0' : text, style);
}

const SIZES: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e4, 'K']];

/** Labels for a run of axis ticks, all written the same way and never two alike. */
export function formatTicks(ticks: readonly number[], style: NumberStyle = PLAIN): string[] {
  if (style.isYear) return ticks.map(String);
  const largest = Math.max(...ticks.map(Math.abs));
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : largest || 1;
  const digitsFor = (size: number) => Math.min(12, Math.max(0, -Math.floor(Math.log10(size) + 1e-9)));

  const [from, letter] = SIZES.find(([size]) => largest >= size) ?? [1, ''];
  const divisor = letter === 'K' ? 1000 : from;
  // 3.94512M is harder to read than 3,945,120, so closely spaced ticks are written in full.
  const short = digitsFor(step / divisor) <= 2;
  const by = short ? divisor : 1;
  const digits = digitsFor(step / by);
  const format = fixed(digits);
  return ticks.map((t) => {
    if (t === 0 && by > 1) return withUnit('0', style);
    return withUnit(format.format(t === 0 ? 0 : t / by) + (short ? letter : ''), style);
  });
}

export type DateUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDate(ms: number, hasTime = false): string {
  if (Number.isNaN(ms)) return '–';
  const d = new Date(ms);
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return hasTime ? `${day}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day;
}

/** A date standing for the whole day, week, month, quarter or year that starts on it. */
export function formatBucket(ms: number, unit: DateUnit): string {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  switch (unit) {
    case 'year': return String(year);
    case 'quarter': return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${year}`;
    case 'month': return `${MONTHS[d.getUTCMonth()]} ${year}`;
    case 'week': return `Week of ${formatDate(ms)}`;
    case 'day': return formatDate(ms);
  }
}

/** Text for one cell in the table. Numbers and dates are tidied; text is left as typed. */
export function formatCell(column: Column, row: number): string {
  if (column.type === 'text') return column.raw[row];
  const value = column.values[row];
  if (Number.isNaN(value)) return column.raw[row].trim();
  if (column.type === 'date') return formatDate(value, column.hasTime);
  return column.isYear ? String(value) : withUnit(fixed(column.decimals).format(value), styleOf(column));
}

/**
 * Roughly how wide a label will be, in pixels. Layout runs without a browser, so this is a
 * table of character widths for an ordinary sans, rounded up so that labels have room.
 */
export function textWidth(text: string, size = 12): number {
  let em = 0;
  for (const ch of text) {
    if (/[ilj.,:;'|!()[\] ]/.test(ch)) em += 0.32;
    else if (/[mwMW@%]/.test(ch)) em += 0.92;
    else if (/[A-Z0-9₹€£$&]/.test(ch)) em += 0.66;
    else if (ch.codePointAt(0)! > 0x2e7f) em += 1.05;
    else em += 0.56;
  }
  return em * size;
}

export function shorten(text: string, width: number, size = 12): string {
  if (textWidth(text, size) <= width) return text;
  const chars = [...text];
  while (chars.length > 1 && textWidth(chars.join('') + '…', size) > width) chars.pop();
  return chars.join('').trimEnd() + '…';
}
