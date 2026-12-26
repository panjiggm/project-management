import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const worker = cloudflareTest(async () => ({
  config: true,
  miniflare: {
    bindings: {
      TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, 'migrations')),
      BETTER_AUTH_SECRET: 'only-for-tests-only-for-tests-only-for-tests',
      SIGNUP_ALLOWLIST: 'budi@mail.com, Sari@Mail.com, ani@mail.com, dedi@mail.com',
    },
  },
}));

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [worker],
        test: {
          name: 'worker',
          include: ['test/worker/**/*.test.js'],
          setupFiles: ['test/worker/setup.js'],
          // CommonJS packages that the Workers test runtime can't load file by file.
          deps: { optimizer: { ssr: { enabled: true, include: ['sanitize-html'] } } },
        },
      },
      { test: { name: 'unit', environment: 'node', setupFiles: ['test/unit/setup.js'], include: ['test/unit/**/*.test.js'] } },
    ],
  },
});
