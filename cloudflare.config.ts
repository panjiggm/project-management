import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.js' with { type: 'cf-worker' };

/* One complete Worker per mode. Secrets are declared here and set outside the repository. */
const MODES = {
  development: { APP_ENV: 'development', APP_URL: 'http://localhost:5173', EMAIL_FROM: 'dev@localhost.test' },
  test: { APP_ENV: 'test', APP_URL: 'https://app.test', EMAIL_FROM: 'test@app.test' },
  staging: { APP_ENV: 'staging', APP_URL: 'https://projects-staging.assistlabs.co', EMAIL_FROM: 'noreply@projects.assistlabs.co' },
  production: { APP_ENV: 'production', APP_URL: 'https://projects.assistlabs.co', EMAIL_FROM: 'noreply@projects.assistlabs.co' },
} as const;

export default defineConfig(({ mode }) => {
  const vars = MODES[(mode ?? 'production') as keyof typeof MODES];
  if (!vars) throw new Error(`Unknown mode "${mode}"`);
  return {
    worker: {
      name: mode === 'staging' ? 'gr8r-studio-staging' : 'gr8r-studio',
      entrypoint,
      compatibilityDate: '2026-12-01',
      assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] },
      observability: { enabled: true },
      env: {
        APP_ENV: bindings.text(vars.APP_ENV),
        APP_URL: bindings.text(vars.APP_URL),
        EMAIL_FROM: bindings.text(vars.EMAIL_FROM),
        SIGNUP_MODE: bindings.text('restricted'),
      },
    },
  };
});
