import { defineConfig } from 'vitest/config';
import { swcPlugin } from './vitest.swc-plugin.js';

/**
 * The unit and integration run (`pnpm --filter @etarkari/api test`).
 *
 * The SWC plugin is required — see `vitest.swc-plugin.ts` — because Nest resolves
 * constructor dependencies from decorator metadata that esbuild does not emit.
 */
export default defineConfig({
  plugins: [swcPlugin],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // `*.e2e.test.ts` is included above on purpose: most of them run without a
    // database and are cheap. The separate `test:e2e` gate (§9) narrows to the
    // same files with a longer timeout and no file parallelism.
    globals: true,
  },
});
