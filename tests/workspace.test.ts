import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startingSpec } from '../src/charts/spec.ts';
import { createTable, setColumnType } from '../src/data/table.ts';
import { readWorkspace, saveWorkspace } from '../src/workspace.ts';

const table = setColumnType(createTable(['Day', 'City', 'N'], [['1/2/2026', 'Pune', '4'], ['3/2/2026', '', 'x']]), 'c3', { type: 'number' });
const workspace = {
  name: 'Trial', table,
  filters: [{ id: 'f1', column: 'c2', test: 'is' as const, value: 'Pune' }],
  charts: [startingSpec(table, 'bar', 'k1'), startingSpec(table, 'histogram', 'k2')],
};

test('a saved workspace opens exactly as it was', () => {
  assert.deepEqual(readWorkspace(JSON.parse(JSON.stringify(saveWorkspace(workspace)))), workspace);
});

test('a damaged file is refused with a reason', () => {
  const damage = (change: (saved: any) => void) => {
    const saved = JSON.parse(JSON.stringify(saveWorkspace(workspace)));
    change(saved);
    return () => readWorkspace(saved);
  };
  assert.throws(() => readWorkspace(null), /not made by Sightline/);
  assert.throws(damage((s) => (s.version = 2)), /newer version/);
  assert.throws(damage((s) => s.columns[1].cells.pop()), /same length/);
  assert.throws(damage((s) => (s.columns[1].id = 'c1')), /share an id/);
  assert.throws(damage((s) => (s.columns[0].cells[0] = 5)), /cells of Day/);
  assert.throws(damage((s) => (s.filters[0].column = 'gone')), /not there/);
  assert.throws(damage((s) => (s.charts[0].kind = 'radar')), /chart is damaged/);
  assert.throws(damage((s) => (s.charts[0].bins = 1e9)), /chart is damaged/);
  assert.throws(damage((s) => delete s.charts), /missing/);
});
