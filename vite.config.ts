import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { createApp } from './server/app.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    {
      // In development the page comes from Vite, and the same server code answers /api.
      name: 'sightline-api',
      configureServer(server) {
        const app = createApp({ data: here('./data'), samples: here('./samples') });
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith('/api/')) void app(req, res);
          else next();
        });
      },
    },
  ],
  server: { host: '127.0.0.1', port: 4361 },
});
