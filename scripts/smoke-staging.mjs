/* Checks a deployed copy: node scripts/smoke-staging.mjs https://projects-staging.assistlabs.co [--live] */
const base = process.argv[2]?.replace(/\/$/, '');
if (!base) throw new Error('Pass the address to check');
let failed = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    console.log('PASS', name, detail ?? '');
  } catch (err) {
    failed++;
    console.log('FAIL', name, '-', err.message);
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

if (process.argv.includes('--live')) {
  await check('WebSocket message within 1000 ms', async () => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/spike/live');
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('could not connect'));
    });
    const got = new Promise((resolve, reject) => {
      ws.onmessage = e => resolve(JSON.parse(e.data));
      setTimeout(() => reject(new Error('no message after 1000 ms')), 1000);
    });
    const start = performance.now();
    const [message] = await Promise.all([got, post('/api/spike/notify', {})]);
    ws.close();
    expect(message.seq === 7, JSON.stringify(message));
    return `${Math.round(performance.now() - start)} ms`;
  });
}
process.exitCode = failed ? 1 : 0;
