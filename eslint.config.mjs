// Shared ESLint flat config. Apps import this and extend with their own rules.
// Philosophy: type-aware linting where it matters (api), fast syntactic elsewhere.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/** @type {import('eslint').Linter.Config[]} */
export const baseConfig = [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.expo/**',
      '**/build/**',
      '**/coverage/**',
      '**/*.d.ts',
      'docs/reference/**',
      'Initials/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.es2023 },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'prefer-const': 'error',
    },
  },
  prettier,
];

/**
 * Node tooling that is not application code.
 *
 * `scripts/*.mjs` are CLIs: their job is to print progress and diagnostics to a
 * terminal, so `no-console` is off there rather than littered with disables.
 * Bundler and framework config files are CommonJS by contract (Metro, PostCSS),
 * so `require` is the correct form in them, not a lint error.
 */
export const nodeToolingConfig = [
  {
    files: ['scripts/**/*.{js,mjs,cjs}'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['**/*.config.{js,cjs}', '**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];

/** Rules applied only to the backend, where floating promises and `any` bite hardest. */
export const apiRules = {
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/no-explicit-any': 'error',
    /**
     * OFF for the API, deliberately.
     *
     * `consistent-type-imports` rewrites `import { X }` to `import type { X }`
     * for anything used only in type position. A class used only as a
     * constructor parameter is exactly that — but NestJS reads constructor
     * parameter types from decorator metadata, and a type-only import is erased
     * at build time, so the metadata becomes `Function` and the app fails at
     * boot with "Nest can't resolve dependencies of X".
     *
     * The project is ESM with emitDecoratorMetadata, which is the combination
     * where this happens silently: typecheck passes, unit tests pass (Vitest
     * used esbuild and did not emit metadata either), and the failure only
     * appears when the process starts. Turning the rule off here is cheaper
     * than a comment on every injected class, and the convention it enforces is
     * wrong for this file set.
     */
    '@typescript-eslint/consistent-type-imports': 'off',
  },
};

/**
 * The same override, applied by path.
 *
 * `lint-staged` runs `eslint --fix` from the repository root, and in flat config
 * ESLint resolves `eslint.config.mjs` from the **cwd**, not from each file's
 * location. So `apps/api/eslint.config.mjs` — which carries `apiRules` — is not
 * loaded for a pre-commit run, the base rule applied, and autofix silently
 * rewrote `import { AppConfig }` to `import { type AppConfig }` in a file whose
 * tests then failed with "Nest can't resolve dependencies of the DbService".
 * Typecheck and unit tests both passed; only the boot failed.
 *
 * Only the one rule is repeated here. The typed rules from `apiRules` need
 * `parserOptions.project`, which is configured in `apps/api/eslint.config.mjs`;
 * copying them to the root would make them error with "you have used a rule
 * which requires type information" instead of running.
 *
 * Keep this in step with `apiRules`. `apps/api/test/di-imports.test.ts` fails if
 * the regression returns, and `test/module-graph.test.ts` fails if a provider's
 * metadata cannot be resolved at all.
 */
export const apiPathConfig = {
  files: ['apps/api/**/*.ts'],
  rules: {
    '@typescript-eslint/consistent-type-imports': 'off',
  },
};

export default [...baseConfig, ...nodeToolingConfig, apiPathConfig];
