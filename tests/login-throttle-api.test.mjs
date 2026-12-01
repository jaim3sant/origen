import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { pbkdf2Sync } from 'node:crypto';
import { seedAdmin } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');

const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec(readFileSync(new URL('../drizzle/0024_login_attempts.sql', import.meta.url), 'utf8'));
sqlite.exec(`CREATE TABLE client_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE, company TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, password_iterations INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', session_revision TEXT NOT NULL DEFAULT '1', password_algorithm TEXT NOT NULL DEFAULT 'pbkdf2', password_identity TEXT, deleted_at INTEGER, registration_id INTEGER UNIQUE, created_at INTEGER NOT NULL)`);
const salt = 'cd'.repeat(16), PASSWORD = 'ClaveBuena-123';
sqlite.prepare("INSERT INTO client_accounts (username,username_key,company,password_hash,password_salt,password_iterations,created_at) VALUES (?,?,?,?,?,?,1)")
  .run('wipalasnacks', 'wipalasnacks', 'Wipala', pbkdf2Sync(PASSWORD, Buffer.from(salt, 'hex'), 1000, 32, 'sha256').toString('hex'), salt, 1000);

function prepared(sql, args = []) {
  return { bind(...values) { return prepared(sql, values); }, async run() { sqlite.prepare(sql).run(...args); return { success: true }; }, async first() { return sqlite.prepare(sql).get(...args) ?? null; }, async all() { return { results: sqlite.prepare(sql).all(...args) }; } };
}
const env = { DB: { prepare: prepared, async batch(statements) { sqlite.exec('BEGIN'); try { const r = []; for (const s of statements) r.push(await s.run()); sqlite.exec('COMMIT'); return r; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } } }, ORIGEN_SESSION_SECRET: 'test-admin', ORIGEN_DRIVER_SESSION_SECRET: 'test-driver', ORIGEN_CLIENT_AUTH_SECRET: 'test-client' };
const ctx = { waitUntil(p) { p.catch(() => {}); }, passThroughOnException() {} };
const login = (path, body, ip) => worker.fetch(new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `${ip}, 10.0.0.1` }, body: JSON.stringify(body) }), env, ctx);
const client = (username, password, ip) => login('/api/clientes/session', { username, password }, ip);

test('five wrong client passwords from one connection lock that user there for 15 minutes', async () => {
  const ip = '200.1.1.1';
  for (let i = 1; i <= 4; i++) {
    const r = await client('wipalasnacks', 'mala', ip);
    assert.equal(r.status, 401);
    const { error } = await r.json();
    if (i < 3) assert.equal(error, 'Usuario o contraseña incorrectos.');
    else assert.match(error, i === 3 ? /quedan 2 intentos/ : /queda 1 intento/);
  }
  const locked = await client('WipalaSnacks', 'mala', ip);
  assert.equal(locked.status, 429);
  assert.equal(locked.headers.get('retry-after'), '900');
  assert.match((await locked.json()).error, /Espera 15 minutos/);
  // Durante el bloqueo ni la contraseña correcta entra desde esa conexión.
  assert.equal((await client('wipalasnacks', PASSWORD, ip)).status, 429);
  // Desde otra conexión el cliente real sigue entrando.
  assert.equal((await client('wipalasnacks', PASSWORD, '200.2.2.2')).status, 200);
  assert.ok(!JSON.stringify(sqlite.prepare('SELECT * FROM login_attempts').all()).includes('mala'), 'nunca se guardan contraseñas');
});

test('the lock ends after its time and a correct login forgets earlier failures', async () => {
  const ip = '200.1.1.1';
  sqlite.prepare("UPDATE login_attempts SET locked_until = ?, window_start = ? WHERE key LIKE 'cliente:%200.1.1.1%'").run(Date.now() - 1, Date.now() - 16 * 60_000);
  assert.equal((await client('wipalasnacks', PASSWORD, ip)).status, 200);
  for (let i = 0; i < 2; i++) await client('wipalasnacks', 'mala', '200.3.3.3');
  assert.equal((await client('wipalasnacks', PASSWORD, '200.3.3.3')).status, 200);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM login_attempts WHERE key = 'cliente:cuenta:200.3.3.3:wipalasnacks'").get().n, 0);
});

test('twenty failures with different users from one connection block that connection', async () => {
  const ip = '200.9.9.9';
  for (let i = 0; i < 19; i++) assert.equal((await client(`usuario${i}`, 'mala', ip)).status, 401);
  assert.equal((await client('usuario19', 'mala', ip)).status, 429);
  assert.equal((await client('otro.usuario', 'mala', ip)).status, 429);
  assert.equal((await client('wipalasnacks', PASSWORD, '200.8.8.8')).status, 200);
});

test('admin and driver logins are locked the same way and per kind of login', async () => {
  const ip = '201.1.1.1';
  for (let i = 0; i < 4; i++) assert.equal((await login('/api/admin/session', { username: 'admin.prueba', password: 'mala' }, ip)).status, 401);
  assert.equal((await login('/api/admin/session', { username: 'admin.prueba', password: 'mala' }, ip)).status, 429);
  for (let i = 0; i < 4; i++) assert.equal((await login('/api/choferes/session', { pin: 'mala' }, ip)).status, 401);
  assert.equal((await login('/api/choferes/session', { pin: 'mala' }, ip)).status, 429);
  // El bloqueo del panel no afecta el ingreso de clientes desde la misma conexión.
  assert.equal((await client('wipalasnacks', PASSWORD, ip)).status, 200);
});
