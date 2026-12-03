import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createApiMiddleware } from './scripts/local-api.mjs';

// En local, `npm run dev` sert aussi les fonctions /api (mêmes fichiers que sur Vercel).
export default defineConfig({
  plugins: [react(), {
    name: 'api-locale',
    configureServer(server) {
      server.middlewares.use(createApiMiddleware((file) => server.ssrLoadModule(file)));
    },
  }],
  build: { outDir: 'dist', sourcemap: false },
});
