import assert from 'node:assert/strict';
import { test } from 'node:test';
import { random } from '../scripts/made-up.ts';
import { OTHER, OTHER_SLOT, binValues, groupRows, pickSeries } from '../src/charts/group.ts';
import { MEASURES } from '../src/charts/spec.ts';
import type { Measure } from '../src/charts/spec.ts';
import { filterRows } from '../src/data/rows.ts';
import { createTable, setCell } from '../src/data/table.ts';
import type { Column } from '../src/data/table.ts';

/** SQLite is the outside opinion: it groups the same rows with code that shares nothing with ours. */
const sqlite = await import('node:sqlite').catch(() => null);

function randomRows(next: () => number): string[][] {
  const names = ['red', 'green', 'blue', 'teal', ''];
  return Array.from({ length: Math.floor(next() * 80) + 1 }, () => [
    names[Math.floor(next() * names.length)],
    next() < 0.15 ? '' : String(Math.round((next() - 0.4) * 2000) / 8),
    next() < 0.1 ? '' : new Date(Date.UTC(2024, 0, 1) + Math.floor(next() * 900) * 86_400_000).toISOString().slice(0, 10),
  ]);
}

const SQL: Record<Measure, string> = {
  count: 'COUNT(*)', sum: 'SUM(v)', mean: 'AVG(v)', min: 'MIN(v)', max: 'MAX(v)',
  median: 'AVG(CASE WHEN v IS NOT NULL AND place IN ((filled + 1) / 2, (filled + 2) / 2) THEN v END)',
};

test('groups match SQLite for every measure, on random tables with random filters', { skip: !sqlite && 'this Node has no SQLite' }, () => {
  const next = random(21);
  for (let round = 0; round < 250; round++) {
    const rows = randomRows(next);
    const table = createTable(['Colour', 'Amount', 'Day'], rows);
    const [colour, amount, day] = table.columns;
    if (amount.type !== 'number' || day.type !== 'date') continue;
    const db = new sqlite!.DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (c TEXT, v REAL, d TEXT)');
    const insert = db.prepare('INSERT INTO t VALUES (?, ?, ?)');
    for (const [c, v, d] of rows) insert.run(c, v === '' ? null : Number(v), d === '' ? null : d);

    const least = Math.round((next() - 0.5) * 100);
    const filtered = next() < 0.5;
    const kept = filterRows(table, filtered ? [{ id: 'f', column: 'c2', test: 'at-least', value: String(least) }] : []);
    const where = filtered ? `v >= ${least}` : '1';

    for (const measure of MEASURES) {
      const keys: [Column, string][] = [[colour, 'c'], [day, "strftime('%Y-%m-01', d)"]];
      for (const [by, key] of keys) {
        const { groups } = groupRows({ rows: kept, by, value: amount, measure, dateUnit: 'month', seriesOf: null, seriesCount: 1 });
        const ours = new Map(groups.map((g) => [by.type === 'date' ? new Date(g.key).toISOString().slice(0, 10) : g.label === '(blank)' ? '' : g.label, g.values[0]]));
        const theirs = db.prepare(`
          SELECT k, ${SQL[measure]} AS r FROM (
            SELECT *, COUNT(v) OVER (PARTITION BY k) AS filled,
              ROW_NUMBER() OVER (PARTITION BY k ORDER BY v IS NULL, v) AS place
            FROM (SELECT ${key} AS k, v FROM t WHERE ${where})
          ) WHERE k IS NOT NULL GROUP BY k`).all() as { k: string; r: number | null }[];
        assert.equal(ours.size, theirs.length, `${measure} by ${key}`);
        for (const { k, r } of theirs) {
          const mine = ours.get(k)!;
          if (r === null) assert.ok(Number.isNaN(mine), `${measure} of ${k}`);
          else assert.ok(Math.abs(mine - r) < 1e-9, `${measure} of ${k}: ${mine} and ${r}`);
        }
      }
    }
    db.close();
  }
});

test('"Other" is measured from its rows, not from the groups inside it', () => {
  const table = createTable(['K', 'V'], [['a', '1'], ['b', '10'], ['b', '10'], ['b', '10'], ['c', '2']]);
  const { groups } = groupRows({
    rows: filterRows(table, []), by: table.columns[0], value: table.columns[1], measure: 'mean', dateUnit: 'day',
    seriesOf: null, seriesCount: 1, keep: new Set([0]),
  });
  assert.equal(groups.find((g) => g.key === OTHER)!.values[0], 8);
});

test('series keep their colours, put the tail in Other, and skip labels nobody uses', () => {
  let table = createTable(['S'], [['x'], ['y'], ['y'], ['z'], ['z'], ['z'], ['']]);
  const pick = (most: number) => {
    const column = table.columns[0];
    assert.ok(column.type === 'text');
    return pickSeries(column, table.rowCount, most).series.map((s) => [s.label, s.slot]);
  };
  assert.deepEqual(pick(2), [['z', 1], ['y', 2], ['Other (2)', OTHER_SLOT]]);
  assert.deepEqual(pick(5), [['z', 1], ['y', 2], ['x', 3], ['(blank)', OTHER_SLOT]]);
  table = setCell(table, 'c1', 0, 'z');
  assert.deepEqual(pick(5), [['z', 1], ['y', 2], ['(blank)', OTHER_SLOT]]);
});

test('every value lands in exactly one bin, and the right one', () => {
  const next = random(8);
  for (let round = 0; round < 1500; round++) {
    const scale = 10 ** Math.floor(next() * 10 - 4);
    const whole = next() < 0.3;
    const values = Float64Array.from({ length: 1 + Math.floor(next() * 200) }, () => {
      const v = (next() - 0.3) * scale;
      return whole ? Math.round(v) : v;
    });
    const bins = binValues(values, next() < 0.5 ? 'auto' : 1 + Math.floor(next() * 60));
    assert.equal(bins.reduce((t, b) => t + b.count, 0), values.length);
    assert.ok(bins.length <= 150, `${bins.length} bins`);
    bins.forEach((bin, i) => {
      const last = i === bins.length - 1;
      const inside = values.filter((v) => v >= bin.from && (last ? v <= bin.to : v < bin.to)).length;
      assert.equal(bin.count, inside, `bin ${bin.from}..${bin.to}`);
      if (i > 0) assert.equal(bin.from, bins[i - 1].to);
    });
  }
});

test('whole numbers never get bins narrower than one', () => {
  assert.deepEqual(binValues(Float64Array.of(1, 2, 2, 3), 40), [{ from: 1, to: 2, count: 1 }, { from: 2, to: 3, count: 3 }]);
});

test('a single category past the limit keeps its name', () => {
  const column = createTable(['S'], [['x'], ['x'], ['x'], ['y'], ['y'], ['z']]).columns[0];
  assert.ok(column.type === 'text');
  assert.deepEqual(pickSeries(column, 6, 2).series.map((s) => [s.label, s.slot]), [['x', 1], ['y', 2], ['z', OTHER_SLOT]]);
});
