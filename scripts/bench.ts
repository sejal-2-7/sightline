/** Times the steps between a CSV file and a chart. `npm run bench -- 200000` picks the size. */
import { cpus } from 'node:os';
import { buildScene } from '../src/charts/scene.ts';
import { startingSpec } from '../src/charts/spec.ts';
import type { ChartKind, ChartSpec } from '../src/charts/spec.ts';
import { parseCsv, writeCsv } from '../src/data/csv.ts';
import { filterRows, sortRows } from '../src/data/rows.ts';
import { createTable, setCell } from '../src/data/table.ts';
import { BIKE_HEADER, bikeHires } from './made-up.ts';

const asked = process.argv.slice(2).map(Number).filter((n) => Number.isInteger(n) && n > 0);
const sizes = asked.length > 0 ? asked : [10_000, 100_000, 1_000_000];

/** The middle of five runs. One slow run should not decide the result. */
function time(work: () => unknown, runs = 5): number {
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return times.sort((a, b) => a - b)[runs >> 1];
}

console.log(`Node ${process.version}, ${cpus()[0].model.trim()}, ${cpus().length} cores. Milliseconds.\n`);
const results: Record<string, Record<string, string>> = {};
for (const size of sizes) {
  const text = writeCsv([BIKE_HEADER, ...bikeHires(size)]);
  const put = (step: string, ms: number) => ((results[step] ??= {})[size.toLocaleString('en-US')] = ms < 10 ? ms.toFixed(1) : ms.toFixed(0));
  const { rows: lines } = parseCsv(text);
  put('read the CSV', time(() => parseCsv(text), 3));
  put('work out types', time(() => createTable(lines[0], lines.slice(1)), 3));
  const table = createTable(lines[0], lines.slice(1));
  const all = filterRows(table, []);
  const filters = [
    { id: 'f1', column: 'c2', test: 'is-not' as const, value: 'Lakeside' },
    { id: 'f2', column: 'c5', test: 'at-least' as const, value: '15' },
  ];
  const kept = filterRows(table, filters);
  const draw = (kind: ChartKind, change: Partial<ChartSpec> = {}) => buildScene(table, kept, { ...startingSpec(table, kind, 'x'), ...change }, 600, 300);
  put('apply two filters', time(() => filterRows(table, filters)));
  put('bar chart, split', time(() => draw('bar', { series: 'c3' })));
  put('line chart by week, split', time(() => draw('line', { series: 'c2' })));
  put('bar chart of medians', time(() => draw('bar', { measure: 'median' })));
  put('scatter chart (4,000 dots)', time(() => draw('scatter')));
  put('histogram', time(() => draw('histogram')));
  put('filter, then redraw all five', time(() => {
    filterRows(table, filters);
    draw('bar', { series: 'c3' });
    draw('line', { series: 'c2' });
    draw('pie');
    draw('scatter');
    draw('histogram');
  }));
  put('sort by a number', time(() => sortRows(table, all, { column: 'c5', direction: 'up' }), 3));
  put('edit one cell', time(() => setCell(table, 'c5', 0, '99')));
}
console.table(results);
