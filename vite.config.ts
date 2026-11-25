import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API_PORT = Number(process.env.ARGUS_PORT ?? process.env.TENSHU_PORT ?? 7077);

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5177,
    open: true,
    proxy: { '/api': `http://127.0.0.1:${API_PORT}` },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 900 },
});
