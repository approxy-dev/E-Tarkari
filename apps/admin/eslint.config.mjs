import { baseConfig } from '../../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    ignores: ['.next/**', 'next-env.d.ts'],
  },
  {
    // scripts/*.mjs are CLIs (the hardcoded-string gate); printing is the job.
    files: ['scripts/**/*.{js,mjs,cjs}'],
    rules: { 'no-console': 'off' },
  },
];
