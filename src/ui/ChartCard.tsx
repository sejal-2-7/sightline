import { useState } from 'react';
import { addsUp, columnsFor, describeChart, hasSeries, KINDS } from '../charts/spec.ts';
import type { ChartKind, ChartSpec, Measure } from '../charts/spec.ts';
import { findColumn } from '../data/table.ts';
import type { Table } from '../data/table.ts';
import type { Action } from '../state.ts';
import { ChartView } from './ChartView.tsx';
import { Icon } from './icons.tsx';

export const KIND_NAMES: Record<ChartKind, string> = { bar: 'Bar', line: 'Line', scatter: 'Scatter', pie: 'Pie', histogram: 'Histogram' };

export function ChartCard({ table, rows, spec, editing, send }: {
  table: Table;
  rows: Int32Array;
  spec: ChartSpec;
  editing: boolean;
  send: (action: Action) => void;
}) {
  const [showNumbers, setShowNumbers] = useState(false);
  const title = describeChart(table, spec);
  return (
    <article className="chart-card" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button className="quiet" aria-pressed={showNumbers} onClick={() => setShowNumbers(!showNumbers)}>Numbers</button>
        <button className="quiet" aria-expanded={editing} onClick={() => send({ do: 'edit-chart', id: editing ? null : spec.id })}>{editing ? 'Done' : 'Edit'}</button>
        <button className="plain" aria-label={`Remove ${title}`} onClick={() => send({ do: 'remove-chart', id: spec.id })}><Icon name="close" /></button>
      </header>
      {editing && <Settings table={table} spec={spec} send={send} />}
      <ChartView table={table} rows={rows} spec={spec} title={title} showNumbers={showNumbers} />
    </article>
  );
}

const MEASURES: [Measure, string][] = [
  ['count', 'Number of rows'], ['sum', 'Total'], ['mean', 'Average'], ['median', 'Median'], ['min', 'Lowest'], ['max', 'Highest'],
];

function Pick<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (value: T) => void }) {
  return (
    <label>{label}
      <select value={value} onChange={(e) => onPick(e.target.value as T)}>
        {!options.some(([v]) => v === value) && <option value={value}>Choose a column</option>}
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

function Settings({ table, spec, send }: { table: Table; spec: ChartSpec; send: (action: Action) => void }) {
  const { kind } = spec;
  const change = (part: Partial<Omit<ChartSpec, 'id' | 'kind'>>) => send({ do: 'change-chart', id: spec.id, change: part });
  const columns = (slot: 'x' | 'y' | 'series') => columnsFor(table, kind, slot).map((c) => [c.id, c.name] as const);
  const none = ['', 'Nothing'] as const;
  const measured = kind === 'bar' || kind === 'line' || kind === 'pie';
  const xLabel = { bar: 'One bar for each', line: 'Along the bottom', scatter: 'Along the bottom', pie: 'One slice for each', histogram: 'Spread of' }[kind];
  const x = findColumn(table, spec.x);

  return (
    <div className="settings">
      <div className="kinds" role="group" aria-label="Kind of chart">
        {KINDS.map((k) => (
          <button key={k} aria-pressed={k === kind} onClick={() => send({ do: 'change-kind', id: spec.id, kind: k })}><Icon name={k} />{KIND_NAMES[k]}</button>
        ))}
      </div>
      <div className="fields">
        <Pick label={xLabel} value={spec.x} options={columns('x')} onPick={(v) => change({ x: v })} />
        {measured && (
          <Pick
            label="Showing" value={spec.measure} options={kind === 'pie' ? MEASURES.filter(([m]) => addsUp(m)) : MEASURES}
            onPick={(measure) => change({ measure, y: spec.y ?? columnsFor(table, kind, 'y')[0]?.id ?? null })}
          />
        )}
        {((measured && spec.measure !== 'count') || kind === 'scatter') && (
          <Pick label={kind === 'scatter' ? 'Up the side' : 'Of'} value={spec.y ?? ''} options={columns('y')} onPick={(v) => change({ y: v })} />
        )}
        {(kind === 'bar' || kind === 'line') && x?.type === 'date' && (
          <Pick
            label="Dates grouped by" value={spec.dateUnit} onPick={(dateUnit) => change({ dateUnit })}
            options={[['auto', 'Whatever fits'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']]}
          />
        )}
        {(kind === 'bar' || kind === 'line' || kind === 'scatter') && (
          <Pick label={kind === 'scatter' ? 'Coloured by' : 'Split by'} value={spec.series ?? ''} options={[none, ...columns('series')]} onPick={(v) => change({ series: v || null })} />
        )}
        {kind === 'bar' && x?.type === 'text' && (
          <Pick label="In order of" value={spec.order} options={[['value', 'Size'], ['label', 'Name']]} onPick={(order) => change({ order })} />
        )}
        {kind === 'histogram' && (
          <Pick
            label="Number of bars" value={String(spec.bins)} onPick={(v) => change({ bins: v === 'auto' ? 'auto' : Number(v) })}
            options={[['auto', 'Whatever suits'], ['5', 'About 5'], ['10', 'About 10'], ['20', 'About 20'], ['40', 'About 40']]}
          />
        )}
        <label>Title
          <input value={spec.title} maxLength={120} placeholder={describeChart(table, { ...spec, title: '' })} onChange={(e) => change({ title: e.target.value })} />
        </label>
        {kind === 'bar' && hasSeries(table, spec) && (
          <label className="tick" title={addsUp(spec.measure) ? undefined : 'Only counts and totals can be stacked'}>
            <input type="checkbox" checked={spec.stacked && addsUp(spec.measure)} disabled={!addsUp(spec.measure)} onChange={(e) => change({ stacked: e.target.checked })} />
            Stack the bars
          </label>
        )}
      </div>
    </div>
  );
}
