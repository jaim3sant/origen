import { getRawDb } from "../db";
import { hashPassword, verifyPassword } from "./passwords";

export class AdminAccountError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

type AdminRow = {
  id: number; name: string; username: string; username_key: string; password_hash: string; password_salt: string;
  password_iterations: number; status: string; session_revision: string; last_login_at: number | null;
};
export type AdminSummary = { id: number; name: string; username: string; status: string; version: string; lastLoginAt: number | null };

const COLUMNS = "id, name, username, status, session_revision, last_login_at";
const summary = (r: Pick<AdminRow, "id" | "name" | "username" | "status" | "session_revision" | "last_login_at">): AdminSummary =>
  ({ id: r.id, name: r.name, username: r.username, status: r.status, version: r.session_revision, lastLoginAt: r.last_login_at });
const keyOf = (value: string) => value.trim().toLocaleLowerCase("es");

function fields(body: Record<string, unknown>) {
  if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 120)
    throw new AdminAccountError("Escribe el nombre del administrador, entre 2 y 120 caracteres.");
  if (typeof body.username !== "string" || !/^[a-zA-Z0-9._@-]{3,80}$/.test(body.username.trim()))
    throw new AdminAccountError("El usuario debe tener entre 3 y 80 caracteres: letras, números, punto, guion, guion bajo o @.");
  return { name: body.name.trim(), username: body.username.trim(), key: keyOf(body.username) };
}

function checkPassword(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length < 10 || value.length > 128 || !value.trim())
    throw new AdminAccountError("La contraseña de administrador debe tener entre 10 y 128 caracteres.");
}

function duplicate(error: unknown): never {
  if (error instanceof Error && /unique.*admin_accounts.username_key/i.test(error.message))
    throw new AdminAccountError("Ese usuario de administrador ya existe. Elige otro.", 409);
  throw error;
}

export async function listAdmins() {
  const { results } = await getRawDb().prepare(`SELECT ${COLUMNS} FROM admin_accounts WHERE status != 'deleted' ORDER BY name, id`).all<AdminRow>();
  return results.map(summary);
}

export async function createAdmin(body: Record<string, unknown>) {
  const value = fields(body);
  checkPassword(body.password);
  const hash = await hashPassword(body.password), now = Date.now();
  try {
    const row = await getRawDb().prepare(`INSERT INTO admin_accounts (name, username, username_key, password_hash, password_salt, password_iterations, status, session_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?) RETURNING ${COLUMNS}`)
      .bind(value.name, value.username, value.key, hash.passwordHash, hash.passwordSalt, hash.passwordIterations, crypto.randomUUID(), now, now).first<AdminRow>();
    if (!row) throw new Error("No se pudo crear el administrador");
    return summary(row);
  } catch (error) { duplicate(error); }
}

// actorId: administrador que hace el cambio (null en la configuración inicial).
export async function updateAdmin(body: Record<string, unknown>, actorId: number | null, remove = false) {
  if (!Number.isInteger(body.id) || typeof body.version !== "string") throw new AdminAccountError("Actualiza el listado antes de editar el administrador.", 409);
  const db = getRawDb();
  const current = await db.prepare("SELECT * FROM admin_accounts WHERE id = ? AND status != 'deleted'").bind(body.id).first<AdminRow>();
  if (!current) throw new AdminAccountError("Administrador no encontrado.", 404);
  if (current.session_revision !== body.version) throw new AdminAccountError("El administrador cambió. Actualiza el listado antes de editarlo.", 409);
  const value = remove ? { name: current.name, username: current.username, key: current.username_key } : fields(body);
  const status = remove ? "deleted" : body.status ?? current.status;
  if (status !== "active" && status !== "inactive" && status !== "deleted") throw new AdminAccountError("Estado inválido.");
  if (!remove && status === "deleted") throw new AdminAccountError("Estado inválido.");
  if (status !== "active" && current.status === "active") {
    if (current.id === actorId) throw new AdminAccountError("No puedes desactivar ni eliminar tu propio acceso. Pídeselo a otro administrador.", 409);
    const others = await db.prepare("SELECT count(*) AS n FROM admin_accounts WHERE status = 'active' AND id != ?").bind(current.id).first<{ n: number }>();
    if (!others?.n) throw new AdminAccountError("Debe quedar al menos un administrador activo.", 409);
  }
  const reset = !remove && body.password !== undefined && body.password !== "";
  if (reset) checkPassword(body.password);
  const hash = reset ? await hashPassword(body.password as string)
    : { passwordHash: current.password_hash, passwordSalt: current.password_salt, passwordIterations: current.password_iterations };
  try {
    // Cambiar la revisión cierra las sesiones abiertas de esa cuenta.
    const row = await db.prepare(`UPDATE admin_accounts SET name = ?, username = ?, username_key = ?, status = ?, password_hash = ?, password_salt = ?, password_iterations = ?, session_revision = ?, updated_at = ? WHERE id = ? AND session_revision = ? AND status != 'deleted' RETURNING ${COLUMNS}`)
      .bind(value.name, value.username, value.key, status, hash.passwordHash, hash.passwordSalt, hash.passwordIterations, crypto.randomUUID(), Date.now(), current.id, body.version).first<AdminRow>();
    if (!row) throw new AdminAccountError("El administrador cambió. Actualiza el listado.", 409);
    return remove ? null : summary(row);
  } catch (error) { duplicate(error); }
}

export async function authenticateAdmin(username: unknown, password: unknown) {
  if (typeof username !== "string" || typeof password !== "string" || username.length > 80 || password.length > 128 || !password) return null;
  const db = getRawDb();
  const row = await db.prepare("SELECT * FROM admin_accounts WHERE username_key = ?").bind(keyOf(username)).first<AdminRow>();
  if (!row || row.status !== "active" || !await verifyPassword(password, row)) return null;
  await db.prepare("UPDATE admin_accounts SET last_login_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  return row;
}
