import { useId } from 'react';
import type { Filter, FilterTest } from '../data/rows.ts';
import { compileFilter, testsFor } from '../data/rows.ts';
import { findColumn } from '../data/table.ts';
import type { Table } from '../data/table.ts';
import type { Action } from '../state.ts';
import { Icon } from './icons.tsx';

const TEXT_WORDS: Record<FilterTest, string> = {
  is: 'is', 'is-not': 'is not', contains: 'contains', 'at-least': 'at least', 'at-most': 'at most', blank: 'is blank', 'not-blank': 'is not blank',
};
const DATE_WORDS: Record<FilterTest, string> = { ...TEXT_WORDS, 'at-least': 'on or after', 'at-most': 'on or before', is: 'is on', 'is-not': 'is not on' };

export function Filters({ table, filters, send }: { table: Table; filters: readonly Filter[]; send: (action: Action) => void }) {
  return (
    <div className="filters" role="group" aria-label="Filters">
      {filters.map((filter) => <FilterRow key={filter.id} table={table} filter={filter} send={send} />)}
      <button className="quiet" disabled={table.columns.length === 0} onClick={() => send({ do: 'add-filter', column: (table.columns.find((c) => c.type === 'text') ?? table.columns[0]).id })}>
        <Icon name="plus" />Add filter
      </button>
    </div>
  );
}

function FilterRow({ table, filter, send }: { table: Table; filter: Filter; send: (action: Action) => void }) {
  const list = useId();
  const column = findColumn(table, filter.column)!;
  const words = column.type === 'date' ? DATE_WORDS : TEXT_WORDS;
  const change = (part: Partial<Omit<Filter, 'id'>>) => send({ do: 'change-filter', id: filter.id, change: part });
  const needsValue = filter.test !== 'blank' && filter.test !== 'not-blank';
  const unusable = needsValue && filter.value.trim() !== '' && compileFilter(table, filter) === null;
  return (
    <div className={`filter ${unusable ? 'unusable' : ''}`}>
      <select aria-label="Column to filter" value={filter.column} onChange={(e) => change({ column: e.target.value })}>
        {table.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <select aria-label="Test" value={filter.test} onChange={(e) => change({ test: e.target.value as FilterTest })}>
        {testsFor(column).map((test) => <option key={test} value={test}>{words[test]}</option>)}
      </select>
      {needsValue && (
        <input
          aria-label="Value" type={column.type === 'date' ? 'date' : 'text'} inputMode={column.type === 'number' ? 'decimal' : undefined}
          value={filter.value} list={column.type === 'text' ? list : undefined} placeholder={column.type === 'number' ? 'a number' : 'a value'}
          aria-invalid={unusable} title={unusable ? 'This is not a number, so the filter is not doing anything yet' : undefined}
          onChange={(e) => change({ value: e.target.value })}
        />
      )}
      {column.type === 'text' && needsValue && (
        <datalist id={list}>{column.labels.slice(0, 200).map((label) => <option key={label} value={label} />)}</datalist>
      )}
      <button className="plain" aria-label={`Remove the filter on ${column.name}`} onClick={() => send({ do: 'remove-filter', id: filter.id })}><Icon name="close" /></button>
    </div>
  );
}
