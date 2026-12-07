import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: { input: { embed: page('./embed/index.html'), api: page('./api/index.html') } },
  },
  server: { proxy: { '/api/item': 'http://127.0.0.1:3000', '/api/items': 'http://127.0.0.1:3000', '/api/packs': 'http://127.0.0.1:3000', '/api/player': 'http://127.0.0.1:3000' } },
});
