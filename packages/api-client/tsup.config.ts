import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  // `base-url` is its own entry so web/admin `next.config.ts` can import
  // the same-origin proxy rules without pulling the whole client (and
  // the generated contract behind it) into config loading.
  entry: { index: 'src/index.ts', 'base-url': 'src/base-url.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  // Same watch-mode rule as packages/shared: never unlink dist files
  // the apps hold open (Windows EPERM).
  clean: !options.watch,
  treeshake: true,
  splitting: false,
  target: 'es2022',
  external: ['@etarkari/shared'],
}));
