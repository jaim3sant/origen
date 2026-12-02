// Sesiones de administrador para las pruebas: crea la tabla admin_accounts con la
// migración real, registra un administrador y firma su cookie igual que lib/admin-auth.ts.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const ADMIN_ACCOUNTS_SQL = readFileSync(new URL('../../drizzle/0021_admin_accounts.sql', import.meta.url), 'utf8').replaceAll('--> statement-breakpoint', '');
export const TEST_ADMIN = { id: 1, revision: 'test-admin-revision' };

export function seedAdmin(sqlite, { id = TEST_ADMIN.id, revision = TEST_ADMIN.revision, username = 'admin.prueba', status = 'active' } = {}) {
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='admin_accounts'").get()) sqlite.exec(ADMIN_ACCOUNTS_SQL);
  sqlite.prepare("INSERT INTO admin_accounts (id,name,username,username_key,password_hash,password_salt,password_iterations,status,session_revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,1)")
    .run(id, 'Admin Prueba', username, username.toLowerCase(), 'x'.repeat(64), '0'.repeat(32), 1000, status, revision);
}

export function signAdminToken(secret, { id = TEST_ADMIN.id, revision = TEST_ADMIN.revision, exp = Date.now() + 3600_000 } = {}) {
  const payload = Buffer.from(JSON.stringify({ id, revision, exp })).toString('base64url');
  return `v1.${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

export const adminCookie = (secret, options) => `origen_admin=${signAdminToken(secret, options)}`;

// Las sesiones de cliente solo valen para cuentas registradas en client_accounts.
const CLIENT_ACCOUNTS_SQL = `CREATE TABLE IF NOT EXISTS client_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE, company TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, password_iterations INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', session_revision TEXT NOT NULL DEFAULT '1', password_algorithm TEXT NOT NULL DEFAULT 'pbkdf2', password_identity TEXT, deleted_at INTEGER, registration_id INTEGER UNIQUE, created_at INTEGER NOT NULL)`;
export function seedClient(sqlite, username, company) {
  sqlite.exec(CLIENT_ACCOUNTS_SQL);
  sqlite.prepare("INSERT INTO client_accounts (username,username_key,company,password_hash,password_salt,password_iterations,created_at) VALUES (?,?,?,?,?,?,1)")
    .run(username, username.toLowerCase(), company, 'x'.repeat(64), '0'.repeat(32), 1000);
}

// Columnas de ubicación (drizzle/0023) para las tablas de guías creadas a mano en las pruebas.
// Columnas añadidas a delivery_requests después de v103: ubicación (0023) y tipo de guía (0026).
const { readFileSync: readMigration } = await import('node:fs');
export const DELIVERY_LOCATION_SQL = ['0023_delivery_location.sql', '0026_guide_type.sql', '0027_return_details.sql'].map(file => readMigration(new URL(`../../drizzle/${file}`, import.meta.url), 'utf8').replaceAll('--> statement-breakpoint', '')).join(';\n');
