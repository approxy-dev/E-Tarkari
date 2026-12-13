import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      include: ['src/**/*.ts'],
      // generated.ts is types + a route table (asserted byte-for-byte by
      // generate-api-types.test.ts); client.ts is runtime code and stays in.
      exclude: ['src/**/*.test.ts', 'src/api-types/generated.ts', 'src/api-types/*.typecheck.ts'],
    },
  },
});
