import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { plugins: [cloudflareTest({ config: true })], test: { name: 'worker', include: ['test/worker/**/*.test.js'] } },
      { test: { name: 'unit', environment: 'node', include: ['test/unit/**/*.test.js'] } },
    ],
  },
});
