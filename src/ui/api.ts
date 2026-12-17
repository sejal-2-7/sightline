import type { SavedWorkspace } from '../workspace.ts';

export interface Entry {
  id: string;
  name: string;
  revision: number;
  savedAt: string;
}

async function ask(path: string, options?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('The Sightline server is not answering. Check that npm start is still running.');
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `The server answered with error ${response.status}.`);
  }
  return response;
}

const json = <T>(response: Response) => response.json() as Promise<T>;

export const listSamples = async () => (await json<{ samples: string[] }>(await ask('/api/samples'))).samples;
export const loadSample = async (name: string) => (await ask(`/api/samples/${name}`)).text();
export const listWorkspaces = async () => json<{ entries: Entry[]; damaged: number }>(await ask('/api/workspaces'));
export const loadWorkspace = async (id: string) => json<Entry & { workspace: unknown }>(await ask(`/api/workspaces/${id}`));
export const removeWorkspace = async (id: string) => void (await ask(`/api/workspaces/${id}`, { method: 'DELETE' }));

export async function storeWorkspace(file: { id: string; revision: number } | null, workspace: SavedWorkspace): Promise<Entry> {
  return json<Entry>(
    await ask(file ? `/api/workspaces/${file.id}` : '/api/workspaces', {
      method: file ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: workspace.name, revision: file?.revision ?? 0, workspace }),
    }),
  );
}
