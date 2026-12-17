import { useEffect, useRef, useState } from 'react';
import { listWorkspaces, removeWorkspace } from './api.ts';
import type { Entry } from './api.ts';

export function Dialog({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }} onPointerDown={(e) => e.target === dialog.current && close()}>
      <div className="dialog-body">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

export function PasteDialog({ close, use }: { close: () => void; use: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <Dialog title="Paste a table" close={close}>
      <p>Copy cells from a spreadsheet, or any text with commas between the values. The first line should hold the column names.</p>
      <textarea aria-label="Table text" rows={10} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoFocus />
      <div className="dialog-actions">
        <button className="quiet" onClick={close}>Cancel</button>
        <button className="main" disabled={text.trim() === ''} onClick={() => use(text)}>Use this table</button>
      </div>
    </Dialog>
  );
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function OpenDialog({ current, close, open }: { current: string | null; close: () => void; open: (id: string) => void }) {
  const [list, setList] = useState<{ entries: Entry[]; damaged: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    listWorkspaces().then(setList, (e: Error) => setError(e.message));
  }, []);
  const remove = (entry: Entry) => {
    if (!window.confirm(`Delete "${entry.name}"? This cannot be undone.`)) return;
    removeWorkspace(entry.id).then(
      () => setList((l) => l && { ...l, entries: l.entries.filter((e) => e.id !== entry.id) }),
      (e: Error) => setError(e.message),
    );
  };
  return (
    <Dialog title="Open saved work" close={close}>
      {error && <p className="problem" role="alert">{error}</p>}
      {list?.entries.length === 0 && <p>Nothing has been saved yet.</p>}
      <ul className="saved">
        {list?.entries.map((entry) => (
          <li key={entry.id}>
            <button onClick={() => open(entry.id)}><strong>{entry.name}</strong><span>{when.format(new Date(entry.savedAt))}</span></button>
            {entry.id === current ? <span className="saved-open">Open now</span> : <button className="quiet" onClick={() => remove(entry)} aria-label={`Delete ${entry.name}`}>Delete</button>}
          </li>
        ))}
      </ul>
      {list && list.damaged > 0 && <p className="problem">{list.damaged} saved {list.damaged === 1 ? 'file' : 'files'} could not be read.</p>}
      <div className="dialog-actions"><button className="quiet" onClick={close}>Close</button></div>
    </Dialog>
  );
}
