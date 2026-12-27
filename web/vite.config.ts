/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { replayApiPlugin } from './scripts/replay-api-plugin.ts';

// `npm run dev` and `npm run preview` serve /api/* straight from web/api/data, so the page works with no Python.
// In production the Python backend serves the same four URLs and this plugin is not part of the build.
export default defineConfig({
  plugins: [react(), replayApiPlugin()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 500,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: false,
  },
});
