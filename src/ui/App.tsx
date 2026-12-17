import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { KINDS } from '../charts/spec.ts';
import { parseCsv, writeCsv } from '../data/csv.ts';
import { filterRows, sortRows } from '../data/rows.ts';
import { createTable } from '../data/table.ts';
import { START, isDirty, reduce } from '../state.ts';
import { readWorkspace, saveWorkspace } from '../workspace.ts';
import { listSamples, loadSample, loadWorkspace, storeWorkspace } from './api.ts';
import { ChartCard, KIND_NAMES } from './ChartCard.tsx';
import { Filters } from './Filters.tsx';
import { Icon } from './icons.tsx';
import { OpenDialog, PasteDialog } from './dialogs.tsx';
import { TableView } from './TableView.tsx';

const SAMPLE_WORDS: Record<string, [string, string]> = {
  'bike-hire': ['Bike hires', 'A year of hires in a made-up town'],
  'shop-prices': ['Shop prices', 'Weekly prices in four made-up shops'],
};

interface Notice { text: string; bad: boolean }

export function App() {
  const [state, send] = useReducer(reduce, START);
  const [dialog, setDialog] = useState<'open' | 'paste' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const { workspace, file, sort, editing } = state;
  const dirty = isDirty(state);

  const complain = useCallback((error: unknown) => setNotice({ text: error instanceof Error ? error.message : String(error), bad: true }), []);

  const table = workspace?.table;
  const filters = workspace?.filters;
  const rows = useMemo(() => (table && filters ? filterRows(table, filters) : null), [table, filters]);
  const sorted = useMemo(() => (table && rows ? sortRows(table, rows, sort) : null), [table, rows, sort]);

  const mayReplace = () => !workspace || !dirty || window.confirm('Open another table? Changes you have not saved will be lost.');

  const takeText = (text: string, name: string) => {
    const { rows: lines, problems } = parseCsv(text);
    if (lines.length === 0) return complain('There is no table in that file. It is empty.');
    const [header, ...body] = lines;
    setDialog(null);
    send({ do: 'open', workspace: { name, table: createTable(header, body), filters: [], charts: [] }, file: null });
    setNotice(problems.length > 0 ? { text: problems.join(' '), bad: true } : null);
  };

  const importFile = async (source: File | undefined) => {
    if (!source || !mayReplace()) return;
    try {
      takeText(await source.text(), source.name.replace(/\.[^.]+$/, '') || 'Untitled');
    } catch (error) {
      complain(error);
    }
  };

  const openSample = async (name: string) => {
    try {
      takeText(await loadSample(name), SAMPLE_WORDS[name]?.[0] ?? name);
    } catch (error) {
      complain(error);
    }
  };

  const openSaved = async (id: string) => {
    if (!mayReplace()) return;
    try {
      const { workspace: saved, revision } = await loadWorkspace(id);
      send({ do: 'open', workspace: readWorkspace(saved), file: { id, revision } });
      setNotice(null);
      setDialog(null);
    } catch (error) {
      setDialog(null);
      complain(error);
    }
  };

  const save = useCallback(async () => {
    if (!workspace || saving) return;
    setSaving(true);
    try {
      const named = workspace.name.trim() === '' ? { ...workspace, name: 'Untitled' } : workspace;
      const entry = await storeWorkspace(file, saveWorkspace(named));
      send({ do: 'saved', workspace, file: { id: entry.id, revision: entry.revision } });
      setNotice(null);
    } catch (error) {
      complain(error);
    } finally {
      setSaving(false);
    }
  }, [workspace, file, saving, complain]);

  const exportCsv = () => {
    if (!table || !sorted || !workspace) return;
    const lines = [table.columns.map((c) => c.name), ...Array.from(sorted, (row) => table.columns.map((c) => c.raw[row]))];
    // The mark at the front tells Excel that the file is UTF-8, so ₹ and accents survive.
    const url = URL.createObjectURL(new Blob(['\ufeff', writeCsv(lines)], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${workspace.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'table'}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  useEffect(() => {
    if (!workspace || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [workspace, dirty]);

  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void importFile(e.dataTransfer.files[0]);
      }}
    >
      <header className="topbar">
        <h1>Sightline</h1>
        {workspace && (
          <>
            <input className="name" aria-label="Workspace name" maxLength={120} value={workspace.name} onChange={(e) => send({ do: 'rename', name: e.target.value })} />
            <span className="save-state" role="status">{dirty ? 'Not saved' : 'Saved'}</span>
          </>
        )}
        <nav aria-label="File">
          <button onClick={() => picker.current!.click()}>Import CSV</button>
          <button onClick={() => mayReplace() && setDialog('paste')}>Paste table</button>
          <button onClick={() => setDialog('open')}>Open</button>
          {workspace && <button onClick={exportCsv}>Export CSV</button>}
          {workspace && <button className="main" disabled={!dirty || saving} onClick={() => void save()}>Save</button>}
        </nav>
        <input
          ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden aria-label="CSV file"
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            void importFile(chosen);
          }}
        />
      </header>

      {notice && (
        <div className={`notice ${notice.bad ? 'bad' : ''}`} role="alert">
          <span>{notice.text}</span>
          <button className="plain" aria-label="Dismiss" onClick={() => setNotice(null)}><Icon name="close" /></button>
        </div>
      )}

      {workspace && table && rows && sorted ? (
        <>
          <div className="tools">
            <Filters table={table} filters={workspace.filters} send={send} />
            <div className="add-charts" role="group" aria-label="Add a chart">
              <span>Add a chart</span>
              {KINDS.map((kind) => (
                <button key={kind} disabled={table.columns.length === 0} onClick={() => send({ do: 'add-chart', kind })}><Icon name={kind} />{KIND_NAMES[kind]}</button>
              ))}
            </div>
          </div>
          <main className={workspace.charts.length > 0 ? 'split' : ''}>
            <section className="table-side" aria-label="Table">
              <TableView table={table} rows={sorted} sort={sort} send={send} />
              <p className="count" role="status">
                {rows.length === table.rowCount
                  ? `${table.rowCount.toLocaleString('en-US')} ${table.rowCount === 1 ? 'row' : 'rows'}`
                  : `${rows.length.toLocaleString('en-US')} of ${table.rowCount.toLocaleString('en-US')} rows`}
              </p>
            </section>
            {workspace.charts.length > 0 && (
              <section className="charts" aria-label="Charts">
                {workspace.charts.map((spec) => <ChartCard key={spec.id} table={table} rows={rows} spec={spec} editing={editing === spec.id} send={send} />)}
              </section>
            )}
          </main>
        </>
      ) : (
        <Start importCsv={() => picker.current!.click()} paste={() => setDialog('paste')} openSample={openSample} complain={complain} />
      )}

      {dragging && <div className="drop">Drop a CSV file to open it</div>}
      {dialog === 'open' && <OpenDialog current={file?.id ?? null} close={() => setDialog(null)} open={(id) => void openSaved(id)} />}
      {dialog === 'paste' && <PasteDialog close={() => setDialog(null)} use={(text) => takeText(text, 'Pasted table')} />}
    </div>
  );
}

function Start({ importCsv, paste, openSample, complain }: {
  importCsv: () => void;
  paste: () => void;
  openSample: (name: string) => void;
  complain: (error: unknown) => void;
}) {
  const [samples, setSamples] = useState<string[]>([]);
  useEffect(() => {
    listSamples().then(setSamples, complain);
  }, [complain]);
  return (
    <main className="start">
      <h2>Start with a table</h2>
      <p>Open a CSV file, look through the rows, then add charts beside them. Files stay on this computer.</p>
      <div className="start-actions">
        <button className="main" onClick={importCsv}>Import CSV</button>
        <button className="quiet" onClick={paste}>Paste table</button>
      </div>
      {samples.length > 0 && (
        <>
          <h3>Or try a made-up one</h3>
          <ul>
            {samples.map((name) => (
              <li key={name}>
                <button onClick={() => openSample(name)}><strong>{SAMPLE_WORDS[name]?.[0] ?? name}</strong><span>{SAMPLE_WORDS[name]?.[1]}</span></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
