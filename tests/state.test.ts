import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BIKE_HEADER, bikeHires, random } from '../scripts/made-up.ts';
import { buildScene } from '../src/charts/scene.ts';
import { KINDS } from '../src/charts/spec.ts';
import { filterRows } from '../src/data/rows.ts';
import { createTable, findColumn } from '../src/data/table.ts';
import { START, isDirty, reduce } from '../src/state.ts';
import type { Action, State } from '../src/state.ts';
import { readWorkspace, saveWorkspace } from '../src/workspace.ts';

const workspace = { name: 'Bikes', table: createTable(BIKE_HEADER, bikeHires(60)), filters: [], charts: [] };
const opened = reduce(START, { do: 'open', workspace, file: { id: 'x', revision: 1 } });
const after = (state: State, ...actions: Action[]) => actions.reduce(reduce, state);

test('only real changes count as unsaved', () => {
  assert.ok(!isDirty(opened));
  assert.ok(!isDirty(after(opened, { do: 'sort', column: 'c5' }, { do: 'set-cell', column: 'c2', row: 0, text: workspace.table.columns[1].raw[0] })));
  assert.ok(isDirty(after(opened, { do: 'set-cell', column: 'c2', row: 0, text: 'Elsewhere' })));
  assert.ok(isDirty(reduce(START, { do: 'open', workspace, file: null })), 'a new import is not on disk yet');
});

test('an edit made while a save is running is still unsaved afterwards', () => {
  const first = after(opened, { do: 'rename', name: 'A' });
  const second = after(first, { do: 'rename', name: 'B' });
  const done = after(second, { do: 'saved', workspace: first.workspace!, file: { id: 'x', revision: 2 } });
  assert.ok(isDirty(done));
  assert.equal(done.file!.revision, 2);
});

test('a filter survives its column changing type', () => {
  const state = after(
    opened, { do: 'add-filter', column: 'c5' }, { do: 'change-filter', id: 'f1', change: { value: '20' } },
    { do: 'set-type', column: 'c5', choice: { type: 'text' } },
  );
  assert.deepEqual(state.workspace!.filters, [{ id: 'f1', column: 'c5', test: 'is', value: '20' }]);
});

test('moving a filter to another column starts it again', () => {
  const state = after(
    opened, { do: 'add-filter', column: 'c2' }, { do: 'change-filter', id: 'f1', change: { value: 'Hilltop' } },
    { do: 'change-filter', id: 'f1', change: { column: 'c5' } },
  );
  assert.deepEqual(state.workspace!.filters, [{ id: 'f1', column: 'c5', test: 'at-least', value: '' }]);
});

test('any run of actions leaves work that can be drawn, saved and opened', () => {
  const next = random(77);
  const one = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  const ids = workspace.table.columns.map((c) => c.id);
  for (let round = 0; round < 60; round++) {
    let state = opened;
    for (let i = 0; i < 60; i++) {
      const { charts, filters } = state.workspace!;
      const chart = one(charts)?.id ?? 'none';
      const filter = one(filters)?.id ?? 'none';
      state = reduce(state, one<Action>([
        { do: 'add-chart', kind: one(KINDS) },
        { do: 'change-kind', id: chart, kind: one(KINDS) },
        { do: 'change-chart', id: chart, change: one([{ x: one(ids) }, { y: one(ids) }, { series: one([null, ...ids]) }, { measure: one(['count', 'mean', 'median'] as const) }, { stacked: true }]) },
        { do: 'remove-chart', id: chart },
        { do: 'add-filter', column: one(ids) },
        { do: 'change-filter', id: filter, change: one([{ value: one(['5', 'Hilltop', '2025-06-01', '']) }, { column: one(ids) }]) },
        { do: 'remove-filter', id: filter },
        { do: 'set-cell', column: one(ids), row: Math.floor(next() * 60), text: one(['', '12', 'Hilltop', 'n/a', '2025-02-02']) },
        { do: 'set-type', column: one(ids), choice: { type: one(['text', 'number', 'date'] as const) } },
        { do: 'rename-column', column: one(ids), name: one(['Minutes', 'Other', '', 'Year']) },
        { do: 'sort', column: one(ids) },
      ]));
    }
    const { workspace: end } = state;
    for (const f of end!.filters) assert.ok(findColumn(end!.table, f.column));
    const rows = filterRows(end!.table, end!.filters);
    for (const chart of end!.charts) buildScene(end!.table, rows, chart, 500, 300);
    assert.deepEqual(readWorkspace(JSON.parse(JSON.stringify(saveWorkspace(end!)))), end);
  }
});
