import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
