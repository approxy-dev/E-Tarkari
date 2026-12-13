import { baseConfig, apiRules } from '../../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      parserOptions: {
        // Type-aware rules (no-floating-promises, no-misused-promises) need the
        // TypeScript program, not just a single-file parse. This tsconfig also
        // includes *.test.ts so specs are type-checked too.
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    ...apiRules,
  },
  {
    ignores: ['dist/**', 'coverage/**'],
  },
];
