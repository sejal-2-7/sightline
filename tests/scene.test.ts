import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bikeHires, BIKE_HEADER, random } from '../scripts/made-up.ts';
import { MAX_DOTS, buildScene, findStop } from '../src/charts/scene.ts';
import type { Mark, Scene } from '../src/charts/scene.ts';
import { KINDS, MEASURES, changeKind, checkSpec, describeChart, startingSpec } from '../src/charts/spec.ts';
import type { ChartKind, ChartSpec } from '../src/charts/spec.ts';
import { filterRows } from '../src/data/rows.ts';
import type { Filter } from '../src/data/rows.ts';
import { createTable } from '../src/data/table.ts';
import type { Table } from '../src/data/table.ts';

const bikes = createTable(BIKE_HEADER, bikeHires(1500));
const draw = (table: Table, kind: ChartKind, change: Partial<ChartSpec> = {}, filters: Filter[] = [], width = 560, height = 320) =>
  buildScene(table, filterRows(table, filters), { ...startingSpec(table, kind, 'x'), ...change }, width, height);
const bars = (scene: Scene) => scene.marks.filter((m): m is Extract<Mark, { shape: 'bar' }> => m.shape === 'bar');

test('bar lengths are in proportion to the values', () => {
  const table = createTable(['K', 'V'], [['a', '40'], ['b', '10'], ['c', '-20']]);
  const scene = draw(table, 'bar');
  const [a, b, c] = bars(scene);
  assert.ok(Math.abs(a.height / b.height - 4) < 1e-9);
  assert.ok(Math.abs(c.height / b.height - 2) < 1e-9);
  assert.equal(a.y + a.height, c.y, 'positive bars end where negative ones begin');
  assert.deepEqual([a.end, c.end], ['up', 'down']);
});

test('stacked parts touch end to end and add up to the whole', () => {
  const long = 'a name too long to sit under a column '.repeat(2);
  for (const names of [['a', 'b'], [`${long}a`, `${long}b`]]) {
    const table = createTable(['K', 'S', 'V'], [[names[0], 'x', '30'], [names[0], 'y', '20'], [names[0], 'z', '50'], [names[1], 'x', '100']]);
    const marks = bars(draw(table, 'bar', { series: 'c2', stacked: true }));
    const upright = marks[0].width === marks[1].width && marks[0].x === marks[1].x;
    assert.equal(upright, names[0] === 'a');
    // Read both layouts the same way: how far each part starts and ends from the baseline.
    const base = upright ? marks[0].y + marks[0].height : marks[0].x;
    const spans = marks.map((m) => (upright ? [base - m.y - m.height, base - m.y] : [m.x - base, m.x + m.width - base]));
    const whole = Math.max(...spans.map(([, to]) => to));
    const expected = [[0, 0.3], [0.3, 0.5], [0.5, 1]].map(([from, to]) => [whole * from, whole * to - (to < 1 ? 2 : 0)]);
    for (const part of [...expected, [0, whole]]) {
      assert.ok(spans.some((s) => Math.abs(s[0] - part[0]) < 1e-6 && Math.abs(s[1] - part[1]) < 1e-6), `${part} in ${JSON.stringify(spans)}`);
    }
  }
});

test('averages are never stacked or put in a pie', () => {
  const stacked = draw(bikes, 'bar', { series: 'c3', stacked: true, measure: 'mean' }, [], 1200);
  assert.ok(new Set(bars(stacked).map((m) => m.x)).size > 6, 'bars stand side by side');
  assert.match(draw(bikes, 'pie', { measure: 'mean' }).problem!, /parts of a whole/);
});

test('filtering never changes which colour belongs to which series', () => {
  const colours = (scene: Scene) => new Map(scene.legend.map((l) => [l.label, l.slot]));
  const before = colours(draw(bikes, 'line', { series: 'c2' }));
  const after = colours(draw(bikes, 'line', { series: 'c2' }, [{ id: 'f', column: 'c2', test: 'is-not', value: 'Old Mill' }]));
  assert.ok(!after.has('Old Mill') && after.size === before.size - 1);
  for (const [label, slot] of after) assert.equal(slot, before.get(label), label);
});

test('a missing month is zero in a total and a gap in an average', () => {
  const table = createTable(['Day', 'V'], [['2026-01-05', '4'], ['2026-03-05', '6']]);
  const line = (measure: 'sum' | 'mean') => draw(table, 'line', { measure, dateUnit: 'month' });
  assert.deepEqual(line('sum').numbers.rows, [['Jan 2026', '4'], ['Feb 2026', '0'], ['Mar 2026', '6']]);
  assert.deepEqual(line('mean').numbers.rows[1], ['Feb 2026', '–']);
  const mark = line('mean').marks.find((m) => m.shape === 'line');
  assert.equal(mark?.shape === 'line' && mark.runs.length, 2);
});

test('a long list of categories ends in Other, and the note says so', () => {
  const table = createTable(['K', 'V'], Array.from({ length: 60 }, (_, i) => [`Item ${i}`, String(i)]));
  const scene = draw(table, 'bar');
  assert.equal(scene.numbers.rows.length, 20);
  assert.equal(scene.numbers.rows.at(-1)![0], 'Other');
  assert.equal(scene.numbers.rows.at(-1)![1], String((40 * 41) / 2));
  assert.match(scene.notes.join(), /other 41/);
});

test('pie shares add up, and a negative slice is refused', () => {
  const scene = draw(bikes, 'pie');
  const slices = scene.marks.filter((m) => m.shape === 'slice');
  assert.equal(slices[0].from, 0);
  assert.ok(Math.abs(slices.at(-1)!.to - Math.PI * 2) < 1e-9);
  assert.match(draw(createTable(['K', 'V'], [['a', '-5'], ['b', '9']]), 'pie').problem!, /negative/);
});

test('a big scatter chart draws some of the rows and admits it', () => {
  const big = createTable(BIKE_HEADER, bikeHires(MAX_DOTS + 500));
  const scene = draw(big, 'scatter');
  assert.equal(scene.marks.length, MAX_DOTS);
  assert.match(scene.notes.join(), /Showing 4,000 of 4,500 rows/);
});

test('problems are explained instead of drawn', () => {
  const empty: Filter[] = [{ id: 'f', column: 'c5', test: 'at-least', value: '99999' }];
  assert.match(draw(bikes, 'bar', {}, empty).problem!, /No rows pass the filters/);
  assert.match(draw(bikes, 'line', { x: 'c2' }).problem!, /Station is text/);
  assert.match(draw(bikes, 'bar', { x: 'c6' }).problem!, /histogram/);
  assert.equal(checkSpec(bikes, startingSpec(createTable([], []), 'bar', 'x')), 'Pick a column to chart.');
});

test('charts describe themselves', () => {
  assert.equal(describeChart(bikes, startingSpec(bikes, 'bar', 'x')), 'Total minutes by station');
  assert.equal(describeChart(bikes, { ...startingSpec(bikes, 'line', 'x'), measure: 'count', series: 'c3' }), 'Rows by date, split by rider');
  assert.equal(describeChart(bikes, { ...startingSpec(bikes, 'pie', 'x'), title: ' Mine ' }), 'Mine');
});

test('changing the kind of chart always leaves something that can be drawn', () => {
  for (const from of KINDS) for (const measure of MEASURES) for (const to of KINDS) {
    const spec = changeKind(bikes, { ...startingSpec(bikes, from, 'x'), measure }, to);
    assert.equal(checkSpec(bikes, spec), null, `${from} to ${to} with ${measure}`);
  }
});

test('pointing at any stop finds that stop', () => {
  for (const kind of KINDS) {
    const scene = draw(bikes, kind);
    assert.ok(scene.stops.length > 0);
    scene.stops.forEach((stop, i) => {
      const found = findStop(scene, stop.hit ? stop.hit.x + stop.hit.width / 2 : stop.x, stop.hit ? stop.hit.y + stop.hit.height / 2 : stop.y);
      if (kind === 'scatter') assert.ok(scene.stops[found].x === stop.x && scene.stops[found].y === stop.y);
      else assert.equal(found, i, kind);
    });
    assert.equal(findStop(scene, -500, -500), -1);
  }
});

test('no setting on any odd table gives a mark that is missing, infinite or outside the drawing', () => {
  const next = random(40);
  const one = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  let drawn = 0;
  for (let round = 0; round < 6000; round++) {
    const span = one([0, 3, 60, 900, 20000]);
    const scale = one([0, 1, 1e-6, 1e9]);
    const rows = Array.from({ length: one([0, 1, 2, 5, 40, 120]) }, () => [
      next() < 0.1 ? '' : one(['a', 'b', 'A very long label that will not fit', 'ये लेबल', '3', 'x'.repeat(60)]) + (next() < 0.3 ? Math.floor(next() * 50) : ''),
      next() < 0.1 ? '' : new Date(Date.UTC(1990, 0, 1) + Math.floor(next() * (span + 1)) * 86_400_000).toISOString().slice(0, 10),
      next() < 0.1 ? '' : String((next() - one([0, 0.5, 1])) * scale),
      next() < 0.1 ? '' : String(Math.floor(next() * 6)),
    ]);
    const table = createTable(['Name', 'Day', 'Amount', 'Score'], rows);
    const ids = ['c1', 'c2', 'c3', 'c4'];
    const spec: ChartSpec = {
      id: 'x', kind: one(KINDS), title: '', x: one(ids), y: one([...ids, null]), measure: one(MEASURES), series: one([null, 'c1', 'c4']),
      dateUnit: one(['auto', 'day', 'week', 'month', 'quarter', 'year'] as const), order: one(['value', 'label'] as const),
      stacked: next() < 0.5, bins: one(['auto', 1, 7, 100] as const),
    };
    const width = one([260, 420, 900]);
    const scene = buildScene(table, filterRows(table, []), spec, width, 300);
    if (scene.problem) continue;
    drawn++;
    const where = JSON.stringify(spec);
    const inside = (x: number, y: number) =>
      assert.ok(x >= -0.5 && x <= scene.width + 0.5 && y >= -0.5 && y <= scene.height + 0.5, `${x},${y} in ${scene.width}x${scene.height} ${where}`);
    for (const m of scene.marks) {
      if (m.shape === 'bar') {
        assert.ok(m.width > 0 && m.height > 0, where);
        inside(m.x, m.y);
        inside(m.x + m.width, m.y + m.height);
      } else if (m.shape === 'line') for (const run of m.runs) for (const [x, y] of run) inside(x, y);
      else if (m.shape === 'dot') inside(m.x, m.y);
      else assert.ok(m.to >= m.from && Number.isFinite(m.to), where);
    }
    for (const t of scene.texts) inside(t.x, t.y);
    for (const g of scene.grid) inside(g.x1, g.y1);
    for (const s of scene.stops) inside(s.x, s.y);
    assert.ok(!JSON.stringify(scene).includes('null,null'), where);
  }
  assert.ok(drawn > 1500, `only ${drawn} charts were drawn`);
});
