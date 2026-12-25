import { defineConfig, devices } from '@playwright/test';

/* Runs the built app and Worker on their own port, with their own empty database in .cloudflare/e2e. */
export default defineConfig({
  testDir: 'test/e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 20_000,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'github' : 'list',
  use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5183', actionTimeout: 5000, trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run serve:e2e',
    url: 'http://localhost:5183/api/health',
    timeout: 120_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
