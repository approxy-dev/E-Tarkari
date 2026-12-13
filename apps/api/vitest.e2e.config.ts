import { defineConfig } from 'vitest/config';
import { swcPlugin } from './vitest.swc-plugin.js';

/**
 * The end-to-end gate (`pnpm --filter @etarkari/api test:e2e`).
 *
 * The spec (§9) treats this as a separate gate because these suites may need
 * `etarkari_test` (`pnpm db:test-create`) while the unit run must pass without a
 * database. They are also included by `vitest.config.ts`, so `pnpm test` still
 * covers them — this config only changes how they run:
 *
 *  - no file parallelism, because the suites share a test database and each one
 *    owns a rate-limit budget; running two at once makes an assertion depend on
 *    traffic from the other file; and
 *  - a longer timeout, because cold-start connection attempts to a downed
 *    dependency are slow on this machine and 5 s is not enough.
 *
 * `include` is listed rather than merged from the base config: `mergeConfig`
 * concatenates arrays, which would silently pull the whole unit suite in here.
 */
export default defineConfig({
  plugins: [swcPlugin],
  test: {
    environment: 'node',
    include: ['test/**/*.e2e.test.ts', 'test/**/*.e2e-spec.ts'],
    globals: true,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
