import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the demo from /<repo>/, set by the pages workflow
  base: process.env.VITE_BASE || '/',
  server: {
    port: 3000,
    // so the frontend can call /api without CORS fuss in dev
    proxy: { '/api': process.env.VITE_API_PROXY || 'http://localhost:5000' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.js',
  },
});
