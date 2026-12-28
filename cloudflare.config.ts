import { bindings, defineConfig, exports, triggers } from 'cf/config';
import * as entrypoint from './worker/index.js' with { type: 'cf-worker' };

/* Made up: it only names the simulated database on this computer. "npm run db:migrate:local" uses the same value. */
const LOCAL_DB = { id: '00000000-0000-4000-8000-000000000001', name: 'projects-local' };
const LOCAL_FILES = 'projects-local';

/* One complete Worker per mode. Secrets are declared here and set outside the repository. */
const MODES = {
  development: { APP_ENV: 'development', APP_URL: 'http://localhost:5173', EMAIL_FROM: 'dev@localhost.test', db: LOCAL_DB, files: LOCAL_FILES },
  // The browser tests. Their own port keeps them apart from a running "npm run dev".
  e2e: { APP_ENV: 'development', APP_URL: 'http://localhost:5183', EMAIL_FROM: 'dev@localhost.test', db: LOCAL_DB, files: LOCAL_FILES },
  test: { APP_ENV: 'test', APP_URL: 'https://app.test', EMAIL_FROM: 'test@app.test', db: LOCAL_DB, files: LOCAL_FILES },
  staging: {
    APP_ENV: 'staging',
    APP_URL: 'https://projects-staging.assistlabs.co',
    EMAIL_FROM: 'noreply@projects.assistlabs.co',
    db: { id: '208e2316-01be-49c7-8d25-a476571ca6cb', name: 'assistlabs-projects-staging' },
    files: 'assistlabs-projects-staging-files',
  },
  production: {
    APP_ENV: 'production',
    APP_URL: 'https://projects.assistlabs.co',
    EMAIL_FROM: 'noreply@projects.assistlabs.co',
    db: { id: 'e65a99c6-2157-4ba8-911a-58986a839746', name: 'assistlabs-projects' },
    files: 'assistlabs-projects-files',
  },
} as const;

export default defineConfig(({ mode }) => {
  const vars = MODES[(mode ?? 'production') as keyof typeof MODES];
  if (!vars) throw new Error(`Unknown mode "${mode}"`);
  const live = vars.APP_ENV === 'staging' || vars.APP_ENV === 'production';
  const name = vars.APP_ENV === 'production' ? 'assistlabs-projects' : `assistlabs-projects-${vars.APP_ENV}`;
  return {
    worker: {
      name,
      entrypoint,
      compatibilityDate: '2026-12-01',
      assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*', '/.well-known/*'] },
      // Login and email links only work on APP_URL, so no other address serves the app.
      domains: live ? [new URL(vars.APP_URL).hostname] : [],
      // Every day at 02:17 in Jakarta. The time here is UTC.
      triggers: live ? [triggers.scheduled({ schedule: '17 19 * * *' })] : [],
      workersDev: false,
      previewUrls: false,
      // Invocation logs record full URLs, and the reset link has its token in the path.
      observability: { logs: { enabled: true, invocationLogs: false } },
      exports: { WorkspaceRoom: exports.durableObject({ storage: 'sqlite' }) },
      env: {
        APP_ENV: bindings.text(vars.APP_ENV),
        APP_URL: bindings.text(vars.APP_URL),
        EMAIL_FROM: bindings.text(vars.EMAIL_FROM),
        SIGNUP_MODE: bindings.text('restricted'),
        BETTER_AUTH_SECRET: bindings.secret(),
        SIGNUP_ALLOWLIST: bindings.secret(),
        // A deploy fails without a declared secret, and signing in with Google only works on the live addresses.
        ...(live && { GOOGLE_CLIENT_ID: bindings.secret(), GOOGLE_CLIENT_SECRET: bindings.secret() }),
        DB: bindings.d1(vars.db),
        FILES: bindings.r2({ name: vars.files }),
        ROOMS: bindings.durableObject({ worker: name, exportName: 'WorkspaceRoom' }),
        // Requests to /api/mcp, counted per person.
        MCP_LIMIT: bindings.rateLimit({ namespace: '1001', simple: { limit: 120, period: 60 } }),
        EMAIL: bindings.sendEmail({ allowedSenderAddresses: [vars.EMAIL_FROM] }),
      },
    },
  };
});
