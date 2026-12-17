/** Saved workspaces: one JSON file each, written so that a crash never leaves half a file. */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface Entry {
  id: string;
  name: string;
  revision: number;
  savedAt: string;
}

interface StoredFile extends Entry {
  workspace: unknown;
}

export class Conflict extends Error {}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class Store {
  private readonly folder: string;
  /** Saves run one at a time, so that two of them cannot both pass the revision check. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(folder: string) {
    this.folder = folder;
  }

  /** Ids come from this class, and anything else is refused, so a path can never escape the folder. */
  static isId(id: string): boolean {
    return ID.test(id);
  }

  private path(id: string): string {
    if (!Store.isId(id)) throw new Error('Not a workspace id');
    return join(this.folder, `${id}.json`);
  }

  async read(id: string): Promise<StoredFile | null> {
    try {
      return JSON.parse(await readFile(this.path(id), 'utf8')) as StoredFile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async list(): Promise<{ entries: Entry[]; damaged: number }> {
    const names = await readdir(this.folder).catch(() => [] as string[]);
    const entries: Entry[] = [];
    let damaged = 0;
    for (const file of names) {
      const id = file.replace(/\.json$/, '');
      if (!Store.isId(id) || !file.endsWith('.json')) continue;
      try {
        const saved = await this.read(id);
        if (saved) entries.push({ id, name: String(saved.name), revision: Number(saved.revision), savedAt: String(saved.savedAt) });
      } catch {
        damaged++;
      }
    }
    entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    return { entries, damaged };
  }

  /** Saves a workspace. `revision` is the one the caller last saw, or 0 for a new one. */
  save(id: string | null, revision: number, name: string, workspace: unknown): Promise<Entry> {
    return this.inTurn(async () => {
      const target = id ?? randomUUID();
      const current = id ? await this.read(id) : null;
      if ((current?.revision ?? 0) !== revision) throw new Conflict();
      const entry: Entry = { id: target, name, revision: revision + 1, savedAt: new Date().toISOString() };
      await this.write(this.path(target), JSON.stringify({ ...entry, workspace }));
      return entry;
    });
  }

  remove(id: string): Promise<boolean> {
    return this.inTurn(async () => {
      const path = this.path(id);
      if (!(await stat(path).catch(() => null))) return false;
      await rm(path);
      return true;
    });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  /** Writes beside the real file, waits for the disk, and only then takes its place. */
  private async write(path: string, text: string): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const file = await open(temporary, 'w');
      try {
        await file.writeFile(text);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}
