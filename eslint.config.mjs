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
  },
};

export default [...baseConfig, ...nodeToolingConfig];
