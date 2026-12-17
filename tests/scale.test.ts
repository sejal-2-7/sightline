import assert from 'node:assert/strict';
import { test } from 'node:test';
import { random } from '../scripts/made-up.ts';
import { formatNumber, formatTicks } from '../src/charts/format.ts';
import { dateTicks, niceAxis, nextOf, startOf, unitThatFits } from '../src/charts/scale.ts';

test('axes cover the data, use round steps and have no floating-point dust', () => {
  assert.deepEqual(niceAxis(0, 0.3, 3, true).ticks, [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(niceAxis(3, 97, 5, true).ticks, [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceAxis(-5, 12, 4, true).ticks, [-5, 0, 5, 10, 15]);
  const next = random(3);
  for (let i = 0; i < 5000; i++) {
    const scale = 10 ** Math.floor(next() * 14 - 6);
    const a = (next() - 0.5) * scale;
    const b = (next() - 0.5) * scale;
    const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
    const axis = niceAxis(lo, hi, 2 + Math.floor(next() * 8), next() < 0.5);
    const dust = (hi - lo) * 1e-6;
    assert.ok(axis.min <= lo + dust && axis.max >= hi - dust, `${lo}..${hi} gave ${axis.ticks}`);
    assert.ok(axis.ticks.length >= 2 && axis.ticks.length <= 14, `${axis.ticks.length} ticks`);
    assert.equal(new Set(formatTicks(axis.ticks)).size, axis.ticks.length, `labels repeat: ${formatTicks(axis.ticks)}`);
  }
});

test('an axis for a single value still has a size', () => {
  for (const v of [0, 5, -5, 1e9]) for (const zero of [true, false]) {
    const axis = niceAxis(v, v, 4, zero);
    assert.ok(axis.max > axis.min && axis.min <= v && axis.max >= v);
  }
});

test('calendar units start where the calendar says', () => {
  const at = Date.UTC(2026, 11, 17, 15);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  assert.equal(iso(startOf(at, 'day')), '2026-12-17');
  assert.equal(iso(startOf(at, 'week')), '2026-12-14');
  assert.equal(iso(startOf(at, 'quarter')), '2026-10-01');
  assert.equal(iso(startOf(Date.UTC(1969, 11, 28), 'week')), '1969-12-22');
  assert.equal(iso(nextOf(startOf(at, 'quarter'), 'quarter')), '2027-01-01');
  for (const unit of ['day', 'week', 'month', 'quarter', 'year'] as const) {
    let start = startOf(Date.UTC(1965, 5, 9), unit);
    for (let i = 0; i < 300; i++) {
      const next = nextOf(start, unit);
      assert.equal(startOf(next, unit), next);
      assert.equal(startOf(next - 1, unit), start);
      start = next;
    }
  }
});

test('the date unit gets coarser as the span grows', () => {
  const year = 365 * 86_400_000;
  assert.equal(unitThatFits(0, year / 12, 130), 'day');
  assert.equal(unitThatFits(0, year, 130), 'week');
  assert.equal(unitThatFits(0, year * 8, 130), 'month');
  assert.equal(unitThatFits(0, year * 5000, 130), 'year');
});

test('date ticks stay inside the range and never crowd', () => {
  const next = random(9);
  for (let i = 0; i < 2000; i++) {
    const min = Date.UTC(1950 + Math.floor(next() * 100), 0, 1) + Math.floor(next() * 365) * 86_400_000;
    const max = min + Math.floor(86_400_000 * 10 ** (next() * 5));
    const ticks = dateTicks(min, max, 6);
    assert.ok(ticks.length <= 8, `${ticks.length} ticks`);
    for (const t of ticks) assert.ok(t.at >= min && t.at <= max);
  }
});

test('numbers are written for reading', () => {
  assert.equal(formatNumber(1284.5), '1,284.5');
  assert.equal(formatNumber(-45.5, { unit: '₹', isYear: false }), '-₹45.50');
  assert.equal(formatNumber(1200.001, { unit: '₹', isYear: false }), '₹1,200');
  assert.equal(formatNumber(0.00012345), '0.000123');
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(2026, { unit: '', isYear: true }), '2026');
  assert.equal(formatNumber(NaN), '–');
  assert.deepEqual(formatTicks([0, 10_000, 20_000]), ['0', '10K', '20K']);
  assert.deepEqual(formatTicks([0, 0.5, 1]), ['0.0', '0.5', '1.0']);
});
