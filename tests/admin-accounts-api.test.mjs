import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ADMIN_ACCOUNTS_SQL, signAdminToken } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(ADMIN_ACCOUNTS_SQL);
function prepared(sql, args = []) {
  return {
    bind(...values) { return prepared(sql, values); },
    async run() { const r = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async first() { return sqlite.prepare(sql).get(...args) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...args) }; },
  };
}
const SECRET = 'admin-accounts-secret';
const env = { DB: { prepare: prepared }, ORIGEN_SESSION_SECRET: SECRET, ORIGEN_ADMIN_PIN: '918273', ORIGEN_DRIVER_SESSION_SECRET: 'driver', ORIGEN_CLIENT_AUTH_SECRET: 'client' };
const ctx = { waitUntil(p) { p.catch(() => {}); }, passThroughOnException() {} };
function call(path, method = 'GET', body, cookie = '') {
  return worker.fetch(new Request(`http://localhost${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, ctx);
}
const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];
const login = (username, password) => call('/api/admin/session', 'POST', { username, password });
const principal = { name: 'Mario Principal', username: 'mario', password: 'ClavePrincipal-2030' };
let setupCookie, marioCookie, mario;

test('the shared PIN only opens an initial-setup session while no administrator exists', async () => {
  const status = await call('/api/admin/session');
  assert.equal(status.status, 401);
  assert.equal((await status.json()).setupAvailable, true);
  assert.equal((await call('/api/admin/session', 'POST', { pin: '000000' })).status, 401);
  const r = await call('/api/admin/session', 'POST', { pin: env.ORIGEN_ADMIN_PIN });
  assert.equal(r.status, 200);
  setupCookie = cookieOf(r);
  assert.ok(!setupCookie.includes(SECRET), 'the cookie must never contain the session secret');
  const session = await (await call('/api/admin/session', 'GET', undefined, setupCookie)).json();
  assert.deepEqual(session.admin, { id: null, name: 'Configuración inicial', username: null, setup: true });
});

test('the former cookie format (raw secret) and forged or expired tokens are rejected', async () => {
  for (const cookie of [`origen_admin=${SECRET}`, setupCookie.slice(0, -2) + 'xx', `origen_admin=${signAdminToken('otro-secreto', { id: null, revision: 'setup' })}`, `origen_admin=${signAdminToken(SECRET, { id: null, revision: 'setup', exp: Date.now() - 1 })}`])
    assert.equal((await call('/api/admin/administradores', 'GET', undefined, cookie)).status, 401);
});

test('setup creates the first administrator; then the PIN and the setup session stop working', async () => {
  const r = await call('/api/admin/administradores', 'POST', principal, setupCookie);
  assert.equal(r.status, 201, await r.clone().text());
  mario = (await r.json()).administrador;
  const stored = sqlite.prepare('SELECT * FROM admin_accounts WHERE id = ?').get(mario.id);
  assert.notEqual(stored.password_hash, principal.password);
  assert.equal(stored.password_hash.length, 64);
  assert.equal((await call('/api/admin/administradores', 'GET', undefined, setupCookie)).status, 401);
  const pin = await call('/api/admin/session', 'POST', { pin: env.ORIGEN_ADMIN_PIN });
  assert.equal(pin.status, 401);
  assert.match((await pin.json()).error, /usuario y contraseña/);
  assert.equal((await (await call('/api/admin/session')).json()).setupAvailable, false);
});

test('administrators sign in with username (any case) and password; summaries never expose hashes', async () => {
  assert.equal((await login('mario', 'incorrecta-123')).status, 401);
  const r = await login('MARIO', principal.password);
  assert.equal(r.status, 200);
  marioCookie = cookieOf(r);
  const session = await (await call('/api/admin/session', 'GET', undefined, marioCookie)).json();
  assert.equal(session.admin.name, principal.name);
  const list = await call('/api/admin/administradores', 'GET', undefined, marioCookie);
  const text = await list.text();
  assert.ok(!text.includes('password'));
  assert.ok(JSON.parse(text).administradores[0].lastLoginAt > 0);
  assert.equal((await call('/api/admin/administradores', 'POST', { ...principal, username: 'MARIO' }, marioCookie)).status, 409);
  assert.equal((await call('/api/admin/administradores', 'POST', { ...principal, username: 'otra', password: 'corta' }, marioCookie)).status, 400);
});

test('nobody can lock themselves out or leave the panel without an active administrator', async () => {
  const current = (await (await call('/api/admin/administradores', 'GET', undefined, marioCookie)).json()).administradores[0];
  for (const [method, body] of [['PATCH', { ...current, status: 'inactive' }], ['DELETE', current]]) {
    const r = await call('/api/admin/administradores', method, body, marioCookie);
    assert.equal(r.status, 409);
  }
  assert.equal(sqlite.prepare("SELECT status FROM admin_accounts WHERE id = ?").get(mario.id).status, 'active');
});

test('deactivating or changing the password of another administrator closes their sessions', async () => {
  const created = await call('/api/admin/administradores', 'POST', { name: 'Ana Operaciones', username: 'ana', password: 'ClaveDeAna-2030' }, marioCookie);
  let ana = (await created.json()).administrador;
  const anaCookie = cookieOf(await login('ana', 'ClaveDeAna-2030'));
  assert.equal((await call('/api/admin/administradores', 'GET', undefined, anaCookie)).status, 200);

  let r = await call('/api/admin/administradores', 'PATCH', { ...ana, password: 'NuevaClaveAna-2030' }, marioCookie);
  assert.equal(r.status, 200);
  ana = (await r.json()).administrador;
  assert.equal((await call('/api/admin/administradores', 'GET', undefined, anaCookie)).status, 401);
  assert.equal((await login('ana', 'ClaveDeAna-2030')).status, 401);
  const fresh = cookieOf(await login('ana', 'NuevaClaveAna-2030'));

  r = await call('/api/admin/administradores', 'PATCH', { ...ana, status: 'inactive' }, marioCookie);
  assert.equal(r.status, 200);
  assert.equal((await call('/api/admin/administradores', 'GET', undefined, fresh)).status, 401);
  assert.equal((await login('ana', 'NuevaClaveAna-2030')).status, 401);
  assert.equal((await call('/api/admin/administradores', 'PATCH', { ...ana, status: 'active' }, marioCookie)).status, 409, 'stale versions are rejected');
});

test('client and driver sessions cannot manage administrators', async () => {
  for (const cookie of ['', 'origen_driver=driver', 'origen_cliente=x.y'])
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE'])
      assert.equal((await call('/api/admin/administradores', method, method === 'GET' ? undefined : principal, cookie)).status, 401);
});
