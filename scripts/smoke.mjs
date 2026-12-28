/* Checks a deployed copy: node scripts/smoke.mjs https://projects-staging.assistlabs.co */
const base = process.argv[2]?.replace(/\/$/, '');
if (!base) throw new Error('Pass the address to check');
let failed = 0;

/* Right after a deploy, some of Cloudflare's servers still answer with the previous version. So a check that fails is
   tried again, until 45 seconds after the start for all of them together. Sign-in allows 5 tries a minute, and more would
   only show that limit. */
const PAUSE = 10_000;
const giveUp = Date.now() + 45_000;

async function check(name, fn) {
  for (let tries = 1; ; tries++) {
    try {
      await fn();
      return console.log('PASS', name, tries > 1 ? `(try ${tries})` : '');
    } catch (err) {
      if (Date.now() + PAUSE < giveUp) {
        console.log('WAIT', name, '-', err.message);
        await new Promise(done => setTimeout(done, PAUSE));
        continue;
      }
      failed++;
      return console.log('FAIL', name, '-', err.message);
    }
  }
}
const expect = (ok, message) => {
  if (!ok) throw new Error(message);
};
const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(base).origin }, body: JSON.stringify(body) });

await check('health check', async () => {
  const r = await fetch(base + '/api/health');
  expect(r.status === 200 && (await r.json()).ok, `status ${r.status}`);
});
await check('home page', async () => {
  const r = await fetch(base + '/');
  expect(r.status === 200 && (await r.text()).includes('<title>Assist Projects</title>'), `status ${r.status}`);
});
await check('security headers', async () => {
  const { headers } = await fetch(base + '/login');
  expect(headers.get('content-security-policy')?.includes("script-src 'self';"), 'no Content-Security-Policy');
  expect(headers.get('x-content-type-options') === 'nosniff', 'no nosniff');
});
await check('unknown API path answers JSON 404', async () => {
  const r = await fetch(base + '/api/nope');
  expect(r.status === 404 && (await r.json()).error.code === 'NOT_FOUND', `status ${r.status}`);
});
await check('sign-up is closed to strangers', async () => {
  const r = await post('/api/auth/sign-up/email', { name: 'Smoke', email: 'smoke-test@example.com', password: 'smoke-test-123' });
  const body = await r.json();
  expect(r.status === 403 && body.code === 'SIGNUP_NOT_ALLOWED', `status ${r.status} ${body.code}`);
});
await check('sign-in reads the database', async () => {
  const r = await post('/api/auth/sign-in/email', { email: 'smoke-test@example.com', password: 'smoke-test-123' });
  expect(r.status === 401, `status ${r.status}`);
});
await check('test outbox is not reachable', async () => {
  const r = await fetch(base + '/api/dev/outbox');
  expect(r.status === 404, `status ${r.status}`);
});
await check('live updates need a sign-in', async () => {
  const r = await fetch(base + '/api/w/smoke-test/live');
  expect(r.status === 401, `status ${r.status}`);
});
let metadata;
await check('MCP asks for a sign-in', async () => {
  const r = await post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' });
  expect(r.status === 401, `status ${r.status}`);
  const address = r.headers.get('www-authenticate')?.match(/resource_metadata="([^"]*)"/)?.[1];
  expect(address, 'no resource_metadata in WWW-Authenticate');
  expect(address.startsWith(base + '/'), `resource_metadata is ${address}, not on ${base}`);
  metadata = address;
});
await check('MCP says how to connect', async () => {
  expect(metadata, 'no address to read, see the check above');
  const r = await fetch(metadata);
  const body = await r.json().catch(() => null);
  expect(r.status === 200 && body, `status ${r.status}${body ? '' : ', not JSON'}`);
  expect(body.resource === `${base}/api/mcp`, `resource is ${body.resource}, not ${base}/api/mcp`);
});

process.exitCode = failed ? 1 : 0;
