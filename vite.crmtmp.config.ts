import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
// temporary: same as vite.config.ts but with the file watcher off (the real config forces a full reload on every file change) and /api proxied to the local server
export default defineConfig({ base: './', plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 5307, strictPort: true, watch: null, hmr: false, proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true } } } });
