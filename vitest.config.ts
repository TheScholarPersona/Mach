import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'tools/feature-catalog/test/**/*.test.mjs', 'tools/forge-relay/test/**/*.test.mjs', 'tools/forge-sync/test/**/*.test.mjs', 'tools/forge-apple/test/**/*.test.mjs', 'tools/test/**/*.test.mjs'],
    environment: 'node',
  },
});
