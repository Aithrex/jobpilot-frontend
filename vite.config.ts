import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  base: '/', // absolute paths required for SPA routing on sub-paths
  // Older /assets/<hash> URLs can carry a year-long cached 404 from the
  // December outage. Move the whole module graph, including unchanged chunks.
  build: {
    assetsDir: 'assets/v2',
    rollupOptions: {
      output: {
        // Keep framework code cacheable across changes to product copy and routes.
        manualChunks(id) {
          if (/\/node_modules\/(?:react|react-dom|react-router|react-router-dom|@remix-run\/router|@tanstack\/(?:react-query|query-core))\//.test(id)) {
            return 'framework';
          }
        },
      },
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    // Safety net for local dev: any same-origin `/api/*` call is proxied to the
    // local backend so the app works even if VITE_API_URL is unset or relative.
    // api.ts uses an absolute VITE_API_URL by default, so this is a fallback.
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
}));
