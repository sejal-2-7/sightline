/** Turning the text in a cell into a number or a date, and nothing more clever than that. */

const BLANKS = new Set(['', 'na', 'n/a', '#n/a', 'null', 'none', 'nan', '-', '–', '—']);

/** Blank in a number or date column. Text columns only treat an empty cell as blank. */
export function isBlank(text: string): boolean {
  return BLANKS.has(text.trim().toLowerCase());
}

export interface ParsedNumber {
  value: number;
  /** A currency sign or '%', or '' for a plain number. */
  unit: string;
}

const PLAIN = /^\d+(\.\d*)?(e[+-]?\d+)?$|^\.\d+(e[+-]?\d+)?$/i;
const WESTERN = /^\d{1,3}(,\d{3})+(\.\d*)?$/;
const INDIAN = /^\d{1,2}(,\d{2})*,\d{3}(\.\d*)?$/;

/** Reads 1200, 1,200, 1,20,000, -₹45.50, (300) and 12%. Returns null for anything else. */
export function parseNumber(text: string): ParsedNumber | null {
  let s = text.trim();
  let sign = 1;
  if (s.startsWith('(') && s.endsWith(')')) {
    sign = -1;
    s = s.slice(1, -1).trim();
  }
  let unit = '';
  for (let pass = 0; pass < 2; pass++) {
    if (sign === 1 && /^[-−+]/.test(s)) {
      if (s[0] !== '+') sign = -1;
      s = s.slice(1).trim();
    }
    if (unit === '' && /^[$€£¥₹]/.test(s)) {
      unit = s[0];
      s = s.slice(1).trim();
    }
  }
  if (unit === '' && s.endsWith('%')) {
    unit = '%';
    s = s.slice(0, -1).trim();
  }
  if (!PLAIN.test(s)) {
    if (!WESTERN.test(s) && !INDIAN.test(s)) return null;
    s = s.replaceAll(',', '');
  }
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  return { value: value === 0 ? 0 : sign * value, unit };
}

/** 02139 and 007 are codes, not amounts. Reading them as numbers would lose the zeros. */
export function looksLikeCode(text: string): boolean {
  return /^0\d+$/.test(text.trim());
}

export type DateOrder = 'ymd' | 'dmy' | 'mdy' | 'named';
export const DATE_ORDERS: readonly DateOrder[] = ['ymd', 'dmy', 'mdy', 'named'];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FULL_MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const TIME = String.raw`(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?`;
const YMD = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2})${TIME})?$`);
const SLASHED = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})${TIME}$`);
const DAY_MONTH = /^(\d{1,2})[ -]([a-z]{3,9})\.?,?[ -](\d{4})$/i;
const MONTH_DAY = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i;
const MONTH_YEAR = /^([a-z]{3,9})\.?[ -](\d{4})$/i;

function monthNumber(name: string): number {
  const lower = name.toLowerCase();
  if (lower === 'sept') return 9;
  const short = MONTHS.indexOf(lower);
  return (short >= 0 ? short : FULL_MONTHS.indexOf(lower)) + 1;
}

/** Milliseconds since 1970 in UTC, or NaN when the day does not exist. */
function makeDate(year: number, month: number, day: number, time: (string | undefined)[] = []): number {
  if (month < 1 || month > 12 || day < 1) return NaN;
  const [h = '0', m = '0', s = '0', fraction = '', zone = ''] = time.map((t) => t ?? undefined);
  if (Number(h) > 23 || Number(m) > 59 || Number(s) > 59) return NaN;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return NaN;
  date.setUTCHours(Number(h), Number(m), Number(s), Number((fraction + '000').slice(0, 3)));
  let ms = date.getTime();
  if (zone !== '' && zone !== 'Z') {
    const digits = zone.replace(/[+:-]/g, '');
    const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
    ms -= (zone[0] === '-' ? -1 : 1) * minutes * 60_000;
  }
  return ms;
}

/** Reads a date written in the given order. Returns NaN for anything that is not one. */
export function parseDate(text: string, order: DateOrder): number {
  const s = text.trim();
  if (order === 'ymd') {
    const m = YMD.exec(s);
    return m ? makeDate(+m[1], +m[2], m[3] === undefined ? 1 : +m[3], m.slice(4)) : NaN;
  }
  if (order === 'named') {
    let m = DAY_MONTH.exec(s);
    if (m) return makeDate(+m[3], monthNumber(m[2]), +m[1]);
    m = MONTH_DAY.exec(s);
    if (m) return makeDate(+m[3], monthNumber(m[1]), +m[2]);
    m = MONTH_YEAR.exec(s);
    return m ? makeDate(+m[2], monthNumber(m[1]), 1) : NaN;
  }
  const m = SLASHED.exec(s);
  if (!m) return NaN;
  const [day, month] = order === 'dmy' ? [+m[1], +m[2]] : [+m[2], +m[1]];
  return makeDate(+m[3], month, day, m.slice(4));
}
