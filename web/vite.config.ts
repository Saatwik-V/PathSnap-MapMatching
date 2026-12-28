/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { replayApiPlugin } from './scripts/replay-api-plugin.ts';
import { tripFactsPlugin } from './scripts/trip-facts-plugin.ts';

// `npm run dev` and `npm run preview` serve /api/* straight from web/api/data, so the page works with no Python.
// In production the Python backend serves the same five URLs and this plugin is not part of the build.
// Build facts shown on the System page. Vercel sets the first two; they stay empty (and the page leaves them out) anywhere else.
const define = {
  __BUILD_COMMIT__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA ?? ''),
  __BUILD_BRANCH__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_REF ?? ''),
  __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
};

export default defineConfig({
  define,
  plugins: [react(), replayApiPlugin(), tripFactsPlugin()],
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
