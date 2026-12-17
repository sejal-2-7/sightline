/** The local web server: the built page, the sample tables, and saved workspaces. */
import { readFile, readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { Conflict, Store } from './store.ts';

const MAX_BODY = 64 * 1024 * 1024;
const MAX_NAME = 120;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv; charset=utf-8',
};

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AppOptions {
  data: string;
  samples: string;
  /** The built page. Left out in development, where Vite serves the page itself. */
  dist?: string;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/**
 * Other websites open in the same browser can send requests to this address. Checking who is
 * asking, and under what name, keeps them from reading or changing saved work.
 */
function checkCaller(req: IncomingMessage): void {
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) throw new HttpError(403, 'Unknown host.');
  const { origin } = req.headers;
  if (origin !== undefined && origin !== `http://${host}`) throw new HttpError(403, 'Requests from other sites are refused.');
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  // A plain form on another site cannot send this content type without asking first.
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON.');
  const tooLarge = () => new HttpError(413, `That is more than the ${MAX_BODY / 1024 / 1024} MB a workspace can hold.`);
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'That is not valid JSON.');
  }
}

function readSave(body: unknown): { name: string; revision: number; workspace: unknown } {
  const { name, revision, workspace } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_NAME) {
    throw new HttpError(400, `Give the workspace a name of up to ${MAX_NAME} characters.`);
  }
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) throw new HttpError(400, 'The revision is missing.');
  if (typeof workspace !== 'object' || workspace === null || (workspace as { format?: unknown }).format !== 'sightline') {
    throw new HttpError(400, 'That is not a Sightline workspace.');
  }
  return { name: name.trim(), revision, workspace };
}

export function createApp(options: AppOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const store = new Store(options.data);

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    checkCaller(req);
    const { method } = req;

    if (path === '/api/samples' && method === 'GET') {
      const files = (await readdir(options.samples)).filter((f) => f.endsWith('.csv')).sort();
      return sendJson(res, 200, { samples: files.map((f) => f.slice(0, -4)) });
    }
    const sample = /^\/api\/samples\/([a-z0-9-]+)$/.exec(path);
    if (sample && method === 'GET') {
      const text = await readFile(join(options.samples, `${sample[1]}.csv`)).catch(() => null);
      if (!text) throw new HttpError(404, 'There is no such sample.');
      res.writeHead(200, { 'Content-Type': TYPES['.csv'], 'Cache-Control': 'no-store' });
      res.end(text);
      return;
    }

    if (path === '/api/workspaces') {
      if (method === 'GET') return sendJson(res, 200, await store.list());
      if (method === 'POST') {
        const { name, revision, workspace } = readSave(await readJson(req));
        return sendJson(res, 201, await store.save(null, revision, name, workspace));
      }
      throw new HttpError(405, 'That is not possible here.');
    }
    const id = /^\/api\/workspaces\/([^/]+)$/.exec(path)?.[1];
    if (id !== undefined && Store.isId(id)) {
      if (method === 'GET') {
        const saved = await store.read(id);
        if (!saved) throw new HttpError(404, 'That workspace is no longer there.');
        return sendJson(res, 200, saved);
      }
      if (method === 'PUT') {
        const { name, revision, workspace } = readSave(await readJson(req));
        return sendJson(res, 200, await store.save(id, revision, name, workspace));
      }
      if (method === 'DELETE') {
        if (!(await store.remove(id))) throw new HttpError(404, 'That workspace is no longer there.');
        return sendJson(res, 200, { removed: id });
      }
      throw new HttpError(405, 'That is not possible here.');
    }
    throw new HttpError(404, 'Not found.');
  }

  async function page(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    if (!options.dist) throw new HttpError(404, 'Not found.');
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'That is not possible here.');
    const root = normalize(options.dist + sep);
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    const type = TYPES[extname(file)];
    if (!file.startsWith(root) || !type) throw new HttpError(404, 'Not found.');
    const body = await readFile(file).catch(() => null);
    if (!body) throw new HttpError(404, 'Not found.');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (options.dist) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    }
    try {
      let path: string;
      try {
        path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      } catch {
        throw new HttpError(400, 'That address cannot be read.');
      }
      if (path.startsWith('/api/')) await api(req, res, path);
      else await page(req, res, path);
    } catch (error) {
      if (error instanceof Conflict) {
        return sendJson(res, 409, { error: 'This workspace was saved somewhere else since you opened it.' });
      }
      if (!(error instanceof HttpError)) console.error(error);
      // The rest of an oversized upload is not worth reading.
      if (error instanceof HttpError && error.status === 413) res.setHeader('Connection', 'close');
      if (!res.headersSent) sendJson(res, error instanceof HttpError ? error.status : 500, { error: error instanceof HttpError ? error.message : 'Something went wrong on the server.' });
      else res.end();
    }
  };
}
