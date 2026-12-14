import path from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Web unit tests (T8.01): pure logic only — locale routing, error
 * rendering, location persistence, the hardcoded-string gate. No DOM
 * environment is installed; component/browser tests are T8.08's tooling
 * decision. Runtime smoke (`next start` + curl) covers rendering.
 */
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
