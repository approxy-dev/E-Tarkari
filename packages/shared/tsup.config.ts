import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  entry: {
    index: 'src/index.ts',
    'enums/index': 'src/enums/index.ts',
    'i18n/index': 'src/i18n/index.ts',
    'money/index': 'src/money/index.ts',
    'quantity/index': 'src/quantity/index.ts',
    'constants/index': 'src/constants/index.ts',
    'api-types/index': 'src/api-types/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  // Never clean in watch mode: `turbo dev` runs this watcher alongside the
  // apps importing dist/, and unlinking files they hold open is an EPERM
  // crash on Windows. The one-shot build (which turbo runs first, via the
  // package turbo.json dev -> build dependency) still cleans.
  clean: !options.watch,
  treeshake: true,
  // Nest, Next and Expo all import this package; keep the output boring.
  splitting: false,
  target: 'es2022',
}));
