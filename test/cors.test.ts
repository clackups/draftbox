import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Browser, adminApi, createRepoWithReadme, setup, type TestEnv } from './helpers.ts';
import { finalizeConfig } from '../src/config.ts';

const ORIGIN = 'https://client.example.org';
let open: TestEnv;
let restricted: TestEnv;
let token: string;

async function withRepos(env: TestEnv): Promise<string> {
  await adminApi(env, 'POST', '/api/v1/admin/preregistrations', { email: 'dana@example.com' });
  await new Browser(env).login('dana@example.com', 'Dana');
  const owner = (await env.svc.users.getByEmail('dana@example.com'))!;
  await createRepoWithReadme(env, owner, 'doc', 'public');
  await createRepoWithReadme(env, owner, 'secret', 'private');
  return (await env.svc.tokens.create(owner, { name: 'rw', repoId: null, access: 'write', validityMonths: null, withOtp: false }, null)).value;
}

before(async () => {
  open = await setup();
  token = await withRepos(open);
  restricted = await setup({ corsOrigins: [ORIGIN] });
  await withRepos(restricted);
});

after(() => {
  open.cleanup();
  restricted.cleanup();
});

const preflight = (env: TestEnv, path: string, origin = ORIGIN) => env.app.request(path, {
  method: 'OPTIONS',
  headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type,git-protocol' },
});

test('Git smart HTTP answers preflights and cross-origin requests', async () => {
  const pre = await preflight(open, '/dana/secret.git/git-upload-pack');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(pre.headers.get('Access-Control-Allow-Methods') ?? '', /POST/);
  for (const h of ['Authorization', 'Content-Type', 'Git-Protocol']) {
    assert.match(pre.headers.get('Access-Control-Allow-Headers') ?? '', new RegExp(h));
  }
  // Never credentialed: tokens are sent explicitly, cookies are not used.
  assert.equal(pre.headers.get('Access-Control-Allow-Credentials'), null);

  const refs = await open.app.request('/dana/secret.git/info/refs?service=git-upload-pack', {
    headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
  });
  assert.equal(refs.status, 200);
  assert.equal(refs.headers.get('Access-Control-Allow-Origin'), '*');

  // Errors carry the headers too, so that the client can read them.
  const denied = await open.app.request('/dana/secret.git/info/refs?service=git-upload-pack', { headers: { Origin: ORIGIN } });
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(denied.headers.get('Access-Control-Expose-Headers') ?? '', /WWW-Authenticate/);
});

test('the token exchange API allows cross-origin calls', async () => {
  const pre = await preflight(open, '/api/v1/token-exchange');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), '*');
  const res = await open.app.request('/api/v1/token-exchange', {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: '00000000' }),
  });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(res.headers.get('Access-Control-Expose-Headers') ?? '', /Retry-After/);
});

test('the administrative API and the web UI send no CORS headers', async () => {
  for (const path of ['/api/v1/admin/preregistrations', '/', '/dana/doc']) {
    const res = await open.app.request(path, { headers: { Origin: ORIGIN } });
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null, path);
    const pre = await preflight(open, path);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), null, path);
  }
});

test('configured origins limit cross-origin access', async () => {
  const ok = await preflight(restricted, '/dana/doc.git/git-upload-pack');
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const res = await restricted.app.request('/dana/doc.git/info/refs?service=git-upload-pack', { headers: { Origin: ORIGIN } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(res.headers.get('Vary') ?? '', /Origin/);

  const other = await restricted.app.request('/dana/doc.git/info/refs?service=git-upload-pack', { headers: { Origin: 'https://evil.example' } });
  assert.equal(other.status, 200);
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
  const otherPre = await preflight(restricted, '/api/v1/token-exchange', 'https://evil.example');
  assert.equal(otherPre.headers.get('Access-Control-Allow-Origin'), null);
});

test('corsOrigins is normalized and validated', () => {
  const base = { sessionSecret: 'x'.repeat(40), encryptionKey: 'y'.repeat(40) };
  assert.deepEqual(finalizeConfig(base).corsOrigins, ['*']);
  assert.deepEqual(finalizeConfig({ ...base, corsOrigins: [' https://a.example/ ', ''] }).corsOrigins, ['https://a.example']);
  assert.throws(() => finalizeConfig({ ...base, corsOrigins: 'https://a.example' as unknown as string[] }), /corsOrigins/);
});
