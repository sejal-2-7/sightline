import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const port = Number(process.env.PORT ?? 4360);
const data = process.env.SIGHTLINE_DATA ?? here('../data');

const server = createServer(createApp({ data, samples: here('../samples'), dist: here('../dist') }));
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Try PORT=${port + 1} npm start.` : error);
  process.exit(1);
});
// Only this computer can reach it.
server.listen(port, '127.0.0.1', () => console.log(`Sightline is running at http://localhost:${port}`));
