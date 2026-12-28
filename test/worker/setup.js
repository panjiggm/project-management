import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

/* Every test starts with the real schema and no rows. Except in oauth_resource, which is only filled once per process. */
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const { results } = await env.DB.prepare(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '_cf_%' and name not in ('d1_migrations', 'oauth_resource')",
  ).all();
  if (!results.length) return;
  await env.DB.batch([env.DB.prepare('pragma defer_foreign_keys = on'), ...results.map(t => env.DB.prepare(`delete from "${t.name}"`))]);
});
