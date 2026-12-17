import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatCell, textWidth } from '../charts/format.ts';
import type { Sort } from '../data/rows.ts';
import { choiceOf } from '../data/table.ts';
import type { Column, ColumnType, Table } from '../data/table.ts';
import { DATE_ORDERS } from '../data/values.ts';
import type { DateOrder } from '../data/values.ts';
import type { Action } from '../state.ts';
import { Icon } from './icons.tsx';

const ROW = 30;
const HEAD = 36;
const SPARE = 8;
/** Room for seven-figure row numbers. */
const GUTTER = 64;

/** Wide enough for the name and most of the first cells, within reason. */
function columnWidth(column: Column): number {
  let widest = textWidth(column.name, 13) + 62;
  const step = Math.max(1, Math.floor(column.raw.length / 200));
  for (let row = 0; row < column.raw.length; row += step) widest = Math.max(widest, textWidth(formatCell(column, row), 13) + 26);
  return Math.round(Math.min(280, Math.max(84, widest)));
}

interface Place {
  /** Position in the list of visible rows, not the row number. */
  line: number;
  column: number;
}

export function TableView({ table, rows, sort, send }: { table: Table; rows: Int32Array; sort: Sort | null; send: (action: Action) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  const [active, setActive] = useState<Place>({ line: 0, column: 0 });
  const [draft, setDraft] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  /** Closing the editor moves the focus, which also fires its blur. Only the first one counts. */
  const isEditing = useRef(false);

  // Widths are worked out when the columns change shape, not on every edit, so nothing jumps.
  const shape = table.columns.map((c) => `${c.id}:${c.name}:${c.type}`).join('|');
  const widths = useMemo(() => table.columns.map(columnWidth), [shape]);
  const lefts = useMemo(() => widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, GUTTER)), [widths]);
  const total = widths.reduce((a, b) => a + b, GUTTER);

  useLayoutEffect(() => {
    const element = scroller.current!;
    const measure = () => setView((v) => ({ ...v, height: element.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const line = Math.min(active.line, Math.max(0, rows.length - 1));
  const first = Math.max(0, Math.floor(view.top / ROW) - SPARE);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + SPARE);

  const moveTo = (to: Place) => {
    const next = {
      line: Math.max(0, Math.min(rows.length - 1, to.line)),
      column: Math.max(0, Math.min(table.columns.length - 1, to.column)),
    };
    setActive(next);
    const element = scroller.current!;
    const top = next.line * ROW;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW + HEAD > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW + HEAD - element.clientHeight;
    const left = lefts[next.column];
    if (left - GUTTER < element.scrollLeft) element.scrollLeft = left - GUTTER;
    else if (left + widths[next.column] > element.scrollLeft + element.clientWidth) element.scrollLeft = left + widths[next.column] - element.clientWidth;
  };

  const startEdit = (place: Place) => {
    if (rows.length === 0) return;
    setActive(place);
    isEditing.current = true;
    setDraft(table.columns[place.column].raw[rows[place.line]]);
  };
  const finishEdit = (keep: boolean) => {
    if (!isEditing.current) return;
    isEditing.current = false;
    if (draft !== null && keep) send({ do: 'set-cell', column: table.columns[active.column].id, row: rows[line], text: draft });
    setDraft(null);
    scroller.current!.focus({ preventScroll: true });
  };

  const onKey = (event: React.KeyboardEvent) => {
    if (event.target !== scroller.current || event.ctrlKey || event.metaKey || event.altKey) return;
    const page = Math.max(1, Math.floor((view.height - HEAD) / ROW) - 1);
    const { column } = active;
    const moves: Record<string, Place> = {
      ArrowDown: { line: line + 1, column }, ArrowUp: { line: line - 1, column },
      ArrowRight: { line, column: column + 1 }, ArrowLeft: { line, column: column - 1 },
      PageDown: { line: line + page, column }, PageUp: { line: line - page, column },
      Home: { line, column: 0 }, End: { line, column: table.columns.length - 1 },
    };
    if (moves[event.key]) moveTo(moves[event.key]);
    else if (event.key === 'Enter' || event.key === 'F2') startEdit({ line, column });
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={scroller} className="table" role="grid" tabIndex={0} aria-label="Table"
      aria-rowcount={rows.length + 1} aria-colcount={table.columns.length}
      aria-activedescendant={rows.length > 0 ? `cell-${line}-${active.column}` : undefined}
      onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      onKeyDown={onKey}
    >
      <div className="table-inner" style={{ width: total, height: HEAD + rows.length * ROW }}>
        <div className="table-head" role="row" aria-rowindex={1} style={{ width: total }}>
          <span className="row-number" />
          {table.columns.map((column, c) => (
            <Heading
              key={column.id} column={column} width={widths[c]} sort={sort?.column === column.id ? sort : null} send={send}
              open={menu === column.id} setOpen={(open) => setMenu(open ? column.id : null)}
              nearEnd={c > 0 && c === table.columns.length - 1}
            />
          ))}
        </div>
        {Array.from({ length: Math.max(0, last - first) }, (_, i) => {
          const at = first + i;
          const row = rows[at];
          return (
            <div key={row} className="table-row" role="row" aria-rowindex={at + 2} style={{ top: HEAD + at * ROW, width: total }}>
              <span className="row-number">{row + 1}</span>
              {table.columns.map((column, c) => {
                const here = at === line && c === active.column;
                if (here && draft !== null) {
                  return (
                    <input
                      key={column.id} className="cell-editor" style={{ width: widths[c] }} value={draft} autoFocus
                      aria-label={`${column.name}, row ${row + 1}`}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => finishEdit(true)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' && e.key !== 'Escape') return;
                        e.preventDefault();
                        finishEdit(e.key === 'Enter');
                      }}
                    />
                  );
                }
                const bad = column.type !== 'text' && Number.isNaN(column.values[row]) && column.unreadable > 0 && column.raw[row].trim() !== '';
                return (
                  <span
                    key={column.id} id={`cell-${at}-${c}`} role="gridcell" style={{ width: widths[c] }}
                    className={`cell ${column.type === 'number' ? 'number' : ''} ${here ? 'active' : ''} ${bad ? 'unreadable' : ''}`}
                    title={bad ? `This is not a ${column.type}, so charts leave it out` : undefined}
                    onPointerDown={() => setActive({ line: at, column: c })}
                    onDoubleClick={() => startEdit({ line: at, column: c })}
                  >
                    {formatCell(column, row)}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
      {rows.length === 0 && <p className="table-empty">{table.rowCount === 0 ? 'This table has headings but no rows.' : 'No rows pass the filters.'}</p>}
    </div>
  );
}

const TYPE_NAMES: Record<ColumnType, string> = { number: 'Number', date: 'Date', text: 'Text' };
const ORDER_NAMES: Record<DateOrder, string> = {
  ymd: '2026-12-31', dmy: '31/12/2026 (day first)', mdy: '12/31/2026 (month first)', named: '31 Dec 2026',
};

function Heading({ column, width, sort, send, open, setOpen, nearEnd }: {
  column: Column;
  width: number;
  sort: Sort | null;
  send: (action: Action) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  nearEnd: boolean;
}) {
  return (
    <div className={`heading ${column.type}`} role="columnheader" style={{ width }} aria-sort={sort ? (sort.direction === 'up' ? 'ascending' : 'descending') : 'none'}>
      <button className="heading-name" onClick={() => send({ do: 'sort', column: column.id })} title={`Sort by ${column.name}`}>
        <Icon name={column.type} />
        <span>{column.name}</span>
        {sort && <Icon name={sort.direction} />}
      </button>
      <button className="heading-menu" aria-label={`${column.name} settings`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" />
      </button>
      {open && <ColumnMenu column={column} send={send} close={() => setOpen(false)} nearEnd={nearEnd} />}
    </div>
  );
}

function ColumnMenu({ column, send, close, nearEnd }: { column: Column; send: (action: Action) => void; close: () => void; nearEnd: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(column.name);

  useEffect(() => {
    panel.current!.querySelector('input')!.select();
    const outside = (event: PointerEvent) => {
      const { target } = event;
      if (target instanceof Element && !panel.current?.contains(target) && !target.closest('.heading-menu')) close();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [close]);

  const rename = () => {
    if (name.trim() !== column.name) send({ do: 'rename-column', column: column.id, name });
  };

  return (
    <div
      ref={panel} className={`column-menu ${nearEnd ? 'to-left' : ''}`}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <label>Name
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          rename();
          close();
        }} />
      </label>
      <label>Read as
        <select value={column.type} onChange={(e) => send({ do: 'set-type', column: column.id, choice: { type: e.target.value as ColumnType } })}>
          {Object.entries(TYPE_NAMES).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select>
      </label>
      {column.type === 'date' && (
        <label>Dates look like
          <select value={column.order} onChange={(e) => send({ do: 'set-type', column: column.id, choice: { ...choiceOf(column), order: e.target.value as DateOrder, ambiguous: false } })}>
            {DATE_ORDERS.map((order) => <option key={order} value={order}>{ORDER_NAMES[order]}</option>)}
          </select>
        </label>
      )}
      {column.type === 'date' && column.ambiguous && <p>These dates could be read either way. Day first is assumed.</p>}
      {column.unreadable > 0 && <p>{column.unreadable.toLocaleString('en-US')} {column.unreadable === 1 ? 'cell is' : 'cells are'} not a {column.type}, so charts leave {column.unreadable === 1 ? 'it' : 'them'} out.</p>}
    </div>
  );
}
