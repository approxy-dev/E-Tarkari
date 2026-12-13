import { baseConfig } from '../../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    // scripts/*.mjs are CLIs (the api-types generator, the i18n check):
    // printing progress and diagnostics is their job, same as the root
    // scripts/ override in the shared config.
    files: ['scripts/**/*.{js,mjs,cjs}'],
    rules: { 'no-console': 'off' },
  },
];
