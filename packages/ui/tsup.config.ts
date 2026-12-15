import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  entry: {
    index: 'src/index.ts',
    web: 'src/web.tsx',
    native: 'src/native.tsx',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  // Same watch-mode rule as packages/shared: never unlink dist files
  // the apps hold open (Windows EPERM).
  clean: !options.watch,
  treeshake: true,
  splitting: false,
  target: 'es2022',
  external: ['react', 'react-dom', 'react-native'],
}));
