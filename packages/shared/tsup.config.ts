import { defineConfig } from 'tsup';

export default defineConfig({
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
  clean: true,
  treeshake: true,
  // Nest, Next and Expo all import this package; keep the output boring.
  splitting: false,
  target: 'es2022',
});
