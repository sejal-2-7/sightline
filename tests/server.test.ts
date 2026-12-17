import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.ts';

const folder = await mkdtemp(join(tmpdir(), 'sightline-'));
const data = join(folder, 'data');
const dist = join(folder, 'dist');
await mkdir(dist);
await writeFile(join(dist, 'index.html'), '<p>page</p>');
await writeFile(join(folder, 'outside.html'), 'outside');
const server = createServer(createApp({ data, dist, samples: fileURLToPath(new URL('../samples', import.meta.url)) }));
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const { port } = server.address() as AddressInfo;
after(async () => {
  server.close();
  await rm(folder, { recursive: true });
});

interface Reply { status: number; body: any; headers: Record<string, unknown> }

/** fetch() tidies paths and will not let Host be changed, so this goes one level down. */
function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((done, failed) => {
    const req = request({ port, host: '127.0.0.1', method, path, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        const json = String(res.headers['content-type']).startsWith('application/json');
        done({ status: res.statusCode!, body: json ? JSON.parse(text) : text, headers: res.headers });
      });
    });
    req.on('error', failed);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}

const workspace = { format: 'sightline', version: 1 };

test('a workspace can be saved, listed, opened, saved again and removed', async () => {
  const made = await call('POST', '/api/workspaces', { name: ' First ', revision: 0, workspace });
  assert.equal(made.status, 201);
  assert.equal(made.body.name, 'First');
  const path = `/api/workspaces/${made.body.id}`;
  assert.deepEqual((await call('GET', path)).body.workspace, workspace);
  assert.equal((await call('PUT', path, { name: 'Second', revision: 1, workspace })).body.revision, 2);
  assert.deepEqual((await call('GET', '/api/workspaces')).body.entries.map((e: any) => e.name), ['Second']);
  assert.deepEqual(await readdir(data), [`${made.body.id}.json`], 'no temporary files are left');
  assert.equal((await call('DELETE', path)).status, 200);
  assert.equal((await call('GET', path)).status, 404);
});

test('of many saves from the same starting point, one wins and the rest are told', async () => {
  const { body } = await call('POST', '/api/workspaces', { name: 'Race', revision: 0, workspace });
  const replies = await Promise.all(Array.from({ length: 8 }, () => call('PUT', `/api/workspaces/${body.id}`, { name: 'Race', revision: 1, workspace })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409, 409, 409]);
});

test('a damaged file does not hide the others', async () => {
  await writeFile(join(data, '00000000-0000-4000-8000-000000000000.json'), '{"half":');
  const { body } = await call('GET', '/api/workspaces');
  assert.equal(body.damaged, 1);
  assert.ok(body.entries.length >= 1);
});

test('other sites, other host names and plain forms are refused', async () => {
  const save = { name: 'x', revision: 0, workspace };
  assert.equal((await call('POST', '/api/workspaces', save, { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await call('GET', '/api/workspaces', undefined, { Host: 'evil.example' })).status, 403);
  assert.equal((await call('POST', '/api/workspaces', save, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('POST', '/api/workspaces', save, { Origin: `http://127.0.0.1:${port}` })).status, 201);
});

test('bad requests get an explanation, not a crash', async () => {
  assert.equal((await call('POST', '/api/workspaces', '{nope')).status, 400);
  assert.equal((await call('POST', '/api/workspaces', { name: '', revision: 0, workspace })).status, 400);
  assert.equal((await call('POST', '/api/workspaces', { name: 'x', revision: 0, workspace: {} })).status, 400);
  assert.equal((await call('POST', '/api/workspaces', 'null')).status, 400);
  assert.equal((await call('POST', '/api/workspaces', undefined, { 'Content-Type': 'application/json', 'Content-Length': String(1e9) }).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await call('GET', '/api/workspaces/nope')).status, 404);
  assert.equal((await call('GET', '/%E0%A4%A')).status, 400);
});

test('nothing outside the page folder can be read', async () => {
  assert.match((await call('GET', '/')).body, /page/);
  assert.match(String((await call('GET', '/')).headers['content-security-policy']), /default-src 'none'/);
  for (const path of ['/../outside.html', '/..%2foutside.html', '/%2e%2e/outside.html', '/..%5coutside.html', '/api/samples/..%2f..%2fpackage', '/api/workspaces/..%2f..%2foutside']) {
    assert.equal((await call('GET', path)).status, 404, path);
  }
});

test('samples are listed and can be opened', async () => {
  assert.deepEqual((await call('GET', '/api/samples')).body.samples, ['bike-hire', 'shop-prices']);
  assert.match((await call('GET', '/api/samples/bike-hire')).body, /^Date,Station/);
});
