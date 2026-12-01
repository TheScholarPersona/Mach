import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'tools/feature-catalog/test/**/*.test.mjs'],
    environment: 'node',
  },
});
