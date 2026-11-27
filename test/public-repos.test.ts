import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_EMAIL, Browser, adminApi, setup, type TestEnv } from './helpers.ts';
import { finalizeConfig, type Config } from '../src/config.ts';
import { Context } from '../src/services/context.ts';
import { NodegitBackend } from '../src/git/nodegit.ts';
import type { Repo, User } from '../src/db/models.ts';

const BASE: Partial<Config> = { sessionSecret: 'x'.repeat(40), encryptionKey: 'y'.repeat(40) };

async function register(env: TestEnv, email: string): Promise<{ browser: Browser; user: User }> {
  if (email !== ADMIN_EMAIL) await adminApi(env, 'POST', '/api/v1/admin/preregistrations', { email });
  const browser = new Browser(env);
  await browser.login(email);
  return { browser, user: (await env.svc.users.getByEmail(email))! };
}

// Opens the data directory again, as a restart with `publicRepos` does.
async function restart(env: TestEnv, publicRepos: Config['publicRepos']): Promise<Context> {
  return Context.create({ ...env.config, publicRepos }, new NodegitBackend(), env.mailer);
}

async function visibility(ctx: Context, repo: Repo): Promise<string | undefined> {
  return (await ctx.store.view().get<Repo>(`repos/${repo.id}.json`))?.visibility;
}

test('publicRepos defaults to admin-approved and is validated', () => {
  assert.equal(finalizeConfig(BASE).publicRepos, 'admin-approved');
  assert.equal(finalizeConfig({ ...BASE, publicRepos: 'disabled' }).publicRepos, 'disabled');
  assert.throws(() => finalizeConfig({ ...BASE, publicRepos: 'yes' as Config['publicRepos'] }), /publicRepos/);
});

test('admin-approved: only approved accounts and administrators publish', async () => {
  const env = await setup({ publicRepos: 'admin-approved' });
  try {
    const { browser: ann, user } = await register(env, 'ann@example.com');
    const form = (await ann.get('/new')).text;
    assert.match(form, /value="public"[^>]*disabled/);
    assert.match(form, /needs the approval of an administrator/);

    let res = await ann.post('/new', { name: 'pub', description: '', visibility: 'public' });
    assert.equal(res.res.status, 400);
    assert.match(res.text, /needs the approval of an administrator/);
    assert.equal(await env.svc.repos.getByName(user, 'pub'), null);
    await ann.post('/new', { name: 'doc', description: '', visibility: 'private' });
    res = await ann.post(`/${user.handle}/doc/settings`, { name: 'doc', description: '', visibility: 'public' });
    assert.equal(res.res.status, 400);
    assert.equal((await env.svc.repos.getByName(user, 'doc'))!.visibility, 'private');

    const { browser: admin, user: adminUser } = await register(env, ADMIN_EMAIL);
    assert.match((await admin.get('/admin/users')).text, /Allowed \(administrator\)/);
    await admin.post('/new', { name: 'adm', description: '', visibility: 'public' });
    assert.equal((await env.svc.repos.getByName(adminUser, 'adm'))!.visibility, 'public');

    await admin.post(`/admin/users/${user.id}/approve-public`, {});
    assert.equal((await env.svc.users.getById(user.id))!.publicReposApproved, true);
    assert.doesNotMatch((await ann.get('/new')).text, /value="public"[^>]*disabled/);
    await ann.post(`/${user.handle}/doc/settings`, { name: 'doc', description: '', visibility: 'public' });
    const doc = (await env.svc.repos.getByName(user, 'doc'))!;
    assert.equal(doc.visibility, 'public');

    // Withdrawing the approval makes the account's repositories private.
    await admin.post(`/admin/users/${user.id}/withdraw-public`, {});
    assert.equal((await env.svc.users.getById(user.id))!.publicReposApproved, undefined);
    assert.equal((await env.svc.repos.getById(doc.id))!.visibility, 'private');
    assert.ok(!(await env.svc.ctx.store.view().list('index/public')).includes(doc.id));
    assert.equal((await env.svc.repos.getByName(adminUser, 'adm'))!.visibility, 'public');
  } finally {
    env.cleanup();
  }
});

test('the admin API approves and withdraws public repositories', async () => {
  const env = await setup({ publicRepos: 'admin-approved' });
  try {
    const { user } = await register(env, 'bob@example.com');
    let body = await (await adminApi(env, 'GET', '/api/v1/admin/users/bob@example.com')).json();
    assert.deepEqual(body.publicRepos, { approved: false, allowed: false });
    assert.equal((await adminApi(env, 'PATCH', '/api/v1/admin/users/bob@example.com/public-repos', { approved: 'maybe' })).status, 400);

    let res = await adminApi(env, 'PATCH', '/api/v1/admin/users/bob@example.com/public-repos', { approved: true });
    body = await res.json();
    assert.deepEqual(body.publicRepos, { approved: true, allowed: true });
    const repo = await env.svc.repos.create((await env.svc.users.getById(user.id))!, { name: 'pub', description: '', visibility: 'public' });

    res = await adminApi(env, 'PATCH', '/api/v1/admin/users/bob@example.com/public-repos', { approved: false });
    assert.deepEqual((await res.json()).publicRepos, { approved: false, allowed: false });
    assert.equal((await env.svc.repos.getById(repo.id))!.visibility, 'private');
    assert.equal((await adminApi(env, 'PATCH', '/api/v1/admin/users/nobody@example.com/public-repos', { approved: true })).status, 404);
  } finally {
    env.cleanup();
  }
});

test('allowed lets every account publish; disabled lets nobody', async () => {
  const allowed = await setup({ publicRepos: 'allowed' });
  try {
    const { user } = await register(allowed, 'cid@example.com');
    assert.equal((await allowed.svc.repos.create(user, { name: 'pub', description: '', visibility: 'public' })).visibility, 'public');
  } finally {
    allowed.cleanup();
  }
  const disabled = await setup({ publicRepos: 'disabled' });
  try {
    const { browser, user } = await register(disabled, ADMIN_EMAIL);
    const form = (await browser.get('/new')).text;
    assert.match(form, /value="public"[^>]*disabled/);
    assert.match(form, /not available on this site/);
    await assert.rejects(disabled.svc.repos.create(user, { name: 'pub', description: '', visibility: 'public' }), /public_repos_disabled/);
    // The approval is not offered when the policy does not use it.
    assert.doesNotMatch((await browser.get('/admin/users')).text, /approve-public/);
  } finally {
    disabled.cleanup();
  }
});

test('on start, public repositories that the policy does not allow become private', async () => {
  const env = await setup({ publicRepos: 'allowed' });
  try {
    const { user: plain } = await register(env, 'dan@example.com');
    const { user: approved } = await register(env, 'eve@example.com');
    const { user: admin } = await register(env, ADMIN_EMAIL);
    await env.svc.users.setPublicReposApproved(approved.id, true, 'test');
    const pub = async (owner: User, name: string) => env.svc.repos.create(owner, { name, description: '', visibility: 'public' });
    const plainRepo = await pub(plain, 'a');
    const approvedRepo = await pub(approved, 'b');
    const adminRepo = await pub(admin, 'c');
    const privateRepo = await env.svc.repos.create(plain, { name: 'd', description: '', visibility: 'private' });

    let ctx = await restart(env, 'admin-approved');
    assert.equal(await visibility(ctx, plainRepo), 'private');
    assert.equal(await visibility(ctx, approvedRepo), 'public');
    assert.equal(await visibility(ctx, adminRepo), 'public');
    assert.equal(await visibility(ctx, privateRepo), 'private');
    assert.deepEqual((await ctx.store.view().list('index/public')).sort(), [approvedRepo.id, adminRepo.id].sort());

    // Nothing to change: no new commit.
    const head = ctx.store.head;
    ctx = await restart(env, 'admin-approved');
    assert.equal(ctx.store.head, head);

    ctx = await restart(env, 'disabled');
    for (const repo of [plainRepo, approvedRepo, adminRepo]) assert.equal(await visibility(ctx, repo), 'private');
    assert.deepEqual(await ctx.store.view().list('index/public'), []);
  } finally {
    env.cleanup();
  }
});
