/** Everything that can change, and every way it can. The interface only sends actions. */
import { changeKind, startingSpec } from './charts/spec.ts';
import type { ChartKind, ChartSpec } from './charts/spec.ts';
import { testsFor } from './data/rows.ts';
import type { Filter, Sort } from './data/rows.ts';
import { findColumn, renameColumn, setCell, setColumnType } from './data/table.ts';
import type { TypeChoice } from './data/table.ts';
import type { Workspace } from './workspace.ts';

export interface State {
  /** Null until a table is opened. Any change to saved content makes a new object. */
  workspace: Workspace | null;
  /** The workspace as it is on disk, to tell whether there is anything to save. */
  saved: Workspace | null;
  file: { id: string; revision: number } | null;
  sort: Sort | null;
  /** The chart whose settings are open. */
  editing: string | null;
}

export type Action =
  | { do: 'open'; workspace: Workspace; file: State['file'] }
  | { do: 'saved'; workspace: Workspace; file: NonNullable<State['file']> }
  | { do: 'rename'; name: string }
  | { do: 'set-cell'; column: string; row: number; text: string }
  | { do: 'rename-column'; column: string; name: string }
  | { do: 'set-type'; column: string; choice: TypeChoice }
  | { do: 'sort'; column: string }
  | { do: 'add-filter'; column: string }
  | { do: 'change-filter'; id: string; change: Partial<Omit<Filter, 'id'>> }
  | { do: 'remove-filter'; id: string }
  | { do: 'add-chart'; kind: ChartKind }
  | { do: 'change-chart'; id: string; change: Partial<Omit<ChartSpec, 'id' | 'kind'>> }
  | { do: 'change-kind'; id: string; kind: ChartKind }
  | { do: 'remove-chart'; id: string }
  | { do: 'edit-chart'; id: string | null };

export const START: State = { workspace: null, saved: null, file: null, sort: null, editing: null };

export const isDirty = (state: State) => state.workspace !== state.saved;

/** The first of f1, f2, f3… that is not taken. */
function freeId(prefix: string, taken: readonly { id: string }[]): string {
  for (let i = 1; ; i++) if (!taken.some((t) => t.id === `${prefix}${i}`)) return `${prefix}${i}`;
}

export function reduce(state: State, action: Action): State {
  if (action.do === 'open') {
    const { workspace, file } = action;
    return { ...START, workspace, file, saved: file ? workspace : null };
  }
  const { workspace } = state;
  if (!workspace) return state;
  const { table, filters, charts } = workspace;
  const change = (part: Partial<Workspace>): State => ({ ...state, workspace: { ...workspace, ...part } });

  switch (action.do) {
    case 'saved':
      // Edits made while the save was on its way are still unsaved.
      return { ...state, saved: action.workspace, file: action.file };
    case 'rename':
      return change({ name: action.name });
    case 'set-cell': {
      const next = setCell(table, action.column, action.row, action.text);
      const same = findColumn(next, action.column) === findColumn(table, action.column);
      return same ? state : change({ table: next });
    }
    case 'rename-column': {
      const next = renameColumn(table, action.column, action.name);
      return next === table ? state : change({ table: next });
    }
    case 'set-type': {
      const next = setColumnType(table, action.column, action.choice);
      const column = findColumn(next, action.column);
      if (!column) return state;
      // "At least 5" means nothing once the column is text, so the filter falls back to "is".
      const fixed = filters.map((f) => (f.column === column.id && !testsFor(column).includes(f.test) ? { ...f, test: 'is' as const } : f));
      return change({ table: next, filters: fixed });
    }
    case 'sort': {
      // Each press moves on: up, down, then back to the table's own order.
      const { sort } = state;
      if (sort?.column !== action.column) return { ...state, sort: { column: action.column, direction: 'up' } };
      return { ...state, sort: sort.direction === 'up' ? { column: action.column, direction: 'down' } : null };
    }
    case 'add-filter': {
      const column = findColumn(table, action.column);
      if (!column) return state;
      return change({ filters: [...filters, { id: freeId('f', filters), column: column.id, test: testsFor(column)[0], value: '' }] });
    }
    case 'change-filter':
      return change({
        filters: filters.map((f) => {
          if (f.id !== action.id) return f;
          const next = { ...f, ...action.change };
          const column = findColumn(table, next.column);
          // A value for one column rarely suits another, so changing the column starts again.
          if (column && next.column !== f.column) return { ...next, test: testsFor(column)[0], value: '' };
          return next;
        }),
      });
    case 'remove-filter':
      return change({ filters: filters.filter((f) => f.id !== action.id) });
    case 'add-chart': {
      const spec = startingSpec(table, action.kind, freeId('k', charts));
      return { ...change({ charts: [spec, ...charts] }), editing: spec.id };
    }
    case 'change-chart':
      return change({ charts: charts.map((c) => (c.id === action.id ? { ...c, ...action.change } : c)) });
    case 'change-kind':
      return change({ charts: charts.map((c) => (c.id === action.id ? changeKind(table, c, action.kind) : c)) });
    case 'remove-chart':
      return { ...change({ charts: charts.filter((c) => c.id !== action.id) }), editing: state.editing === action.id ? null : state.editing };
    case 'edit-chart':
      return { ...state, editing: action.id };
  }
}
