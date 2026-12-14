import path from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Web unit tests (T8.01, extended T8.03): pure logic — locale routing,
 * error rendering, location persistence, discovery/geolocation decisions,
 * the hardcoded-string gate — plus server-rendered component markup.
 * No DOM environment is installed; interactive browser tests are
 * T8.08's tooling decision. Runtime smoke (`next start` + curl) covers
 * the rest.
 */
export default defineConfig({
  // Components under test are server-rendered to markup (T8.03); the
  // tsconfig's `jsx: preserve` is for Next, so vitest needs the
  // automatic runtime spelled out.
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
