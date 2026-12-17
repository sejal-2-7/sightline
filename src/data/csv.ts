/** Reading and writing CSV, following RFC 4180 and forgiving what real files get wrong. */

export interface ParsedCsv {
  rows: string[][];
  delimiter: string;
  problems: string[];
}

const DELIMITERS = [',', '\t', ';', '|'];

/**
 * Picks the delimiter that splits the first lines most evenly. Characters inside quotes do
 * not count, so `"Pune, India";4` is read as semicolon-separated.
 */
export function detectDelimiter(text: string): string {
  const counts = DELIMITERS.map(() => [0]);
  let quoted = false;
  let lines = 0;
  for (let i = 0; i < text.length && lines < 20; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) {
      lines++;
      for (const c of counts) c.push(0);
    } else {
      const d = DELIMITERS.indexOf(ch);
      if (d >= 0) counts[d][counts[d].length - 1]++;
    }
  }
  let best = ',';
  let bestScore = 0;
  DELIMITERS.forEach((delimiter, d) => {
    const perLine = counts[d].filter((_, line) => counts.some((c) => c[line] > 0));
    const header = perLine[0] ?? 0;
    if (header === 0) return;
    const same = perLine.filter((n) => n === header).length / perLine.length;
    const score = same * 1000 + Math.min(header, 99);
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  });
  return best;
}

export function parseCsv(input: string, delimiter = detectDelimiter(input)): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  const problems: string[] = [];
  const end = text.length;
  let row: string[] = [];
  let quoted = false;
  let i = 0;

  const finishRow = () => {
    // A line with nothing on it is spacing, not a row. A line holding "" is a row with a blank.
    if (row.length > 1 || row[0] !== '' || quoted) rows.push(row);
    row = [];
    quoted = false;
  };

  while (i < end) {
    if (text[i] === '"') {
      quoted = true;
      let cell = '';
      let from = i + 1;
      for (;;) {
        const quote = text.indexOf('"', from);
        if (quote < 0) {
          problems.push(`The quote opened in row ${rows.length + 1} is never closed, so the rest of the file became one cell.`);
          cell += text.slice(from);
          i = end;
          break;
        }
        cell += text.slice(from, quote);
        if (text[quote + 1] === '"') {
          cell += '"';
          from = quote + 2;
        } else {
          i = quote + 1;
          break;
        }
      }
      // Keep stray text after a closing quote instead of dropping it.
      const start = i;
      while (i < end && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') i++;
      row.push(cell + text.slice(start, i));
    } else {
      const start = i;
      while (i < end && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') i++;
      row.push(text.slice(start, i));
    }

    if (i >= end) break;
    if (text[i] === delimiter) {
      i++;
      if (i >= end) row.push('');
      else if (text[i] === '\n' || text[i] === '\r') {
        row.push('');
        i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
        finishRow();
      }
    } else {
      i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
      finishRow();
    }
  }
  if (row.length > 0) finishRow();
  return { rows, delimiter, problems };
}

function quoteCell(cell: string): string {
  return /[",\r\n]/.test(cell) || cell !== cell.trim() ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export function writeCsv(rows: Iterable<readonly string[]>): string {
  const lines: string[] = [];
  for (const row of rows) {
    // A lone blank cell has to be quoted, or it would read back as an empty line.
    lines.push(row.length === 1 && row[0] === '' ? '""' : row.map(quoteCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
