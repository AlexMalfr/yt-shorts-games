import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  cacheDir: 'node_modules/.vite-headless-control',
  plugins: [react()],
  server: { proxy: {
    '/api': 'http://127.0.0.1:3090',
    '/recordings': 'http://127.0.0.1:3090',
    '/stream': { target: 'ws://127.0.0.1:3090', ws: true },
    '/events': { target: 'ws://127.0.0.1:3090', ws: true },
  } },
  preview: { host: '127.0.0.1', port: 4173 },
});
