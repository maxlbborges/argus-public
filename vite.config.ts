import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API_PORT = Number(process.env.ARGUS_PORT ?? 7077);
const UI_PORT = Number(process.env.ARGUS_UI_PORT ?? 5177);

export default defineConfig({
  plugins: [react()],
  server: {
    port: UI_PORT,
    // The API only accepts Origins on this exact port, so never drift to another one silently.
    strictPort: true,
    open: false,
    // No CORS on the dev server either: the UI is same-origin and nothing else should read it.
    cors: false,
    proxy: {
      // changeOrigin rewrites Host to 127.0.0.1:<API_PORT>, which the API's strict Host check requires.
      '/api': { target: `http://127.0.0.1:${API_PORT}`, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 900 },
});
