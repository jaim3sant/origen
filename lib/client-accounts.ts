import { companyColorKey, isCompanyColor, resolveCompanyColor } from "./company-colors";
import { readCompanyColors } from "./company-color-store";
import { getRawDb } from "../db";
import { canonicalAdminCompanyName } from "./guide-input";
import { managedCredential, hashClientPassword } from "./client-auth";
import { EmailListError, parseEmailList } from "./email";

export class ClientAccountError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export type ClientAccount = { username: string; company: string; status: string; version: string; color?: string; notificationEmail?: string };
const keyOf = (value: string) => value.trim().toLocaleLowerCase("es");
const summary = (row: { username: string; company: string; status: string; session_revision: string }): ClientAccount => ({ username: row.username, company: row.company, status: row.status, version: row.session_revision });

export async function listClientAccounts() {
  const { results } = await getRawDb().prepare(
    "SELECT username, username_key, company, status, session_revision FROM client_accounts ORDER BY username_key",
  ).all<{ username: string; username_key: string; company: string; status: string; session_revision: string }>();
  const accounts = new Map<string, ClientAccount>();
  for (const c of results) if (c.status !== "deleted") accounts.set(c.username_key, summary(c));
  const colors = await readCompanyColors(), emails = await readCompanyEmails();
  return [...accounts.values()].map(c => ({ ...c, color: resolveCompanyColor(c.company, colors), notificationEmail: emails.get(keyOf(c.company)) ?? "" })).sort((a,b) => a.company.localeCompare(b.company,"es") || a.username.localeCompare(b.username,"es"));
}
// Correo(s) de avisos por empresa: lo comparten todos los usuarios de esa empresa.
async function readCompanyEmails() {
  const { results } = await getRawDb().prepare("SELECT name, notification_email FROM companies WHERE notification_email != ''").all<{ name: string; notification_email: string }>();
  return new Map(results.map(r => [keyOf(r.name), r.notification_email]));
}
function normalizedEmails(value: unknown) {
  try { return parseEmailList(value, 5).join(", "); }
  catch (error) { throw new ClientAccountError(error instanceof EmailListError ? error.message : "Revisa los correos de avisos.", 400); }
}
export async function companyNotificationEmail(company: string) {
  const row = await getRawDb().prepare("SELECT notification_email FROM companies WHERE lower(name) = lower(?) LIMIT 1").bind(company).first<{ notification_email: string }>();
  return row?.notification_email ?? "";
}
export async function saveCompanyNotificationEmail(company: string, emails: string) {
  await getRawDb().prepare("INSERT INTO companies (name, created_at, notification_email) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET notification_email = excluded.notification_email")
    .bind(company, Date.now(), emails).run();
}
function validateUsername(username: string) {
  if (!/^[a-zA-Z0-9._@-]{3,80}$/.test(username))
    throw new ClientAccountError("Usa de 3 a 80 caracteres para el usuario: letras, números, punto, guion, guion bajo o @.", 400);
}
function validatePassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || password.length < 8 || password.length > 128 || !password.trim())
    throw new ClientAccountError("La contraseña debe tener entre 8 y 128 caracteres.", 400);
}
async function companyName(value: unknown) {
  if (typeof value !== "string") throw new ClientAccountError("Completa la empresa.", 400);
  const company = canonicalAdminCompanyName(value);
  if (!company || company.length > 120) throw new ClientAccountError("La empresa debe tener entre 1 y 120 caracteres.", 400);
  const known = await getRawDb().prepare("SELECT name FROM companies WHERE lower(name) = lower(?) LIMIT 1").bind(company).first<{ name: string }>();
  return known?.name ?? company;
}
async function ensureAvailable(username: string) {
  const exists = await getRawDb().prepare("SELECT id FROM client_accounts WHERE username_key = ?").bind(keyOf(username)).first();
  if (exists) throw new ClientAccountError("Ese usuario ya existe o está reservado. Elige otro.", 409);
}
function rethrowDuplicate(error: unknown): never {
  if (error instanceof Error && /unique.*client_accounts.username_key/i.test(error.message))
    throw new ClientAccountError("Ese usuario ya existe o está reservado. Elige otro.", 409);
  throw error;
}

export async function createClientAccount(body: { company?: unknown; username?: unknown; password?: unknown; color?: unknown; notificationEmail?: unknown }, registrationId?: number, reviewNote = "") {
  if (typeof body.username !== "string") throw new ClientAccountError("Completa empresa, usuario y contraseña.", 400);
  const username = body.username.trim(); validateUsername(username); validatePassword(body.password);
  const notificationEmail = body.notificationEmail === undefined ? undefined : normalizedEmails(body.notificationEmail);
  const company = await companyName(body.company);
  await ensureAvailable(username);
  if (body.color !== undefined && !isCompanyColor(body.color)) throw new ClientAccountError("Selecciona uno de los colores disponibles.", 400);
  const db = getRawDb(), hash = await hashClientPassword(body.password);
  const color = body.color ?? resolveCompanyColor(company, await readCompanyColors());
  try {
    const operations = [
      registrationId === undefined
        ? db.prepare("INSERT INTO companies (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING").bind(company, Date.now())
        : db.prepare("INSERT INTO companies (name, created_at) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM client_registrations WHERE id = ? AND status = 'pending') ON CONFLICT(name) DO NOTHING").bind(company, Date.now(), registrationId),
      registrationId === undefined
        ? db.prepare("INSERT INTO client_accounts (username, username_key, company, password_hash, password_salt, password_iterations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(username, keyOf(username), company, hash.passwordHash, hash.passwordSalt, hash.passwordIterations, Date.now())
        : db.prepare("INSERT INTO client_accounts (username, username_key, company, password_hash, password_salt, password_iterations, created_at, registration_id) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM client_registrations WHERE id = ? AND status = 'pending')")
          .bind(username, keyOf(username), company, hash.passwordHash, hash.passwordSalt, hash.passwordIterations, Date.now(), registrationId, registrationId),
    ];
    if (body.color !== undefined && registrationId === undefined) operations.push(db.prepare("INSERT INTO company_colors (company_key, color, updated_at) VALUES (?, ?, ?) ON CONFLICT(company_key) DO UPDATE SET color = excluded.color, updated_at = excluded.updated_at").bind(companyColorKey(company), color, Date.now()));
    if (registrationId !== undefined) {
      operations.push(db.prepare("UPDATE client_registrations SET status = 'approved', approved_username = ?, reviewed_at = ?, review_note = ? WHERE id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM client_accounts WHERE registration_id = ? AND username_key = ?)").bind(username, Date.now(), reviewNote, registrationId, registrationId, keyOf(username)));
      if (body.color !== undefined) operations.push(db.prepare("INSERT INTO company_colors (company_key, color, updated_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM client_accounts WHERE registration_id = ? AND username_key = ?) ON CONFLICT(company_key) DO UPDATE SET color = excluded.color, updated_at = excluded.updated_at").bind(companyColorKey(company), color, Date.now(), registrationId, keyOf(username)));
    }
    await db.batch(operations);
  } catch (error) {
    if (error instanceof Error && /unique.*client_accounts.registration_id/i.test(error.message)) throw new ClientAccountError("Esta solicitud ya fue aprobada.", 409);
    rethrowDuplicate(error);
  }
  if (registrationId !== undefined && !await db.prepare("SELECT id FROM client_accounts WHERE registration_id = ? AND username_key = ?").bind(registrationId, keyOf(username)).first()) throw new ClientAccountError("La solicitud ya fue revisada. Actualiza el listado.", 409);
  if (notificationEmail !== undefined) await saveCompanyNotificationEmail(company, notificationEmail);
  return { username, company, status: "active", version: "1", color, notificationEmail: notificationEmail ?? await companyNotificationEmail(company) };
}

type AccountChange = { originalUsername?: unknown; version?: unknown; company?: unknown; username?: unknown; password?: unknown; status?: unknown; color?: unknown; notificationEmail?: unknown };
export async function updateClientAccount(body: AccountChange, remove = false) {
  if (typeof body.originalUsername !== "string" || typeof body.version !== "string") throw new ClientAccountError("Selecciona un usuario y actualiza el listado.", 400);
  const oldKey = keyOf(body.originalUsername), current = await managedCredential(body.originalUsername);
  if (!current || current.status === "deleted") throw new ClientAccountError("Usuario no encontrado.", 404);
  if (current.session_revision !== body.version) throw new ClientAccountError("El usuario cambió. Actualiza el listado antes de editarlo.", 409);
  const username = remove || body.username === undefined ? current.username : typeof body.username === "string" ? body.username.trim() : "";
  const newKey = keyOf(username), renamed = newKey !== oldKey;
  if (renamed) { validateUsername(username); await ensureAvailable(username); }
  else if (!username) throw new ClientAccountError("Completa el usuario.", 400);
  const status = remove ? "deleted" : body.status ?? current.status;
  if (!remove && status !== "active" && status !== "inactive") throw new ClientAccountError("Estado inválido. Usa Activo o Inactivo.", 400);
  // Access management must never rename/reassign the company used by guides.
  if (!remove && body.company !== undefined && (typeof body.company !== "string" || body.company.trim() !== current.company))
    throw new ClientAccountError("La empresa está bloqueada para conservar las guías y los reportes. Solo puedes editar el usuario, la contraseña y el estado.", 400);
  const company = current.company;
  if (!remove && body.color !== undefined && !isCompanyColor(body.color)) throw new ClientAccountError("Selecciona uno de los colores disponibles.", 400);
  const colors = await readCompanyColors();
  const color = !remove && body.color !== undefined ? body.color as string : resolveCompanyColor(company, colors);
  const resetPassword = !remove && body.password !== undefined && body.password !== "";
  if (resetPassword) validatePassword(body.password);
  const notificationEmail = !remove && body.notificationEmail !== undefined ? normalizedEmails(body.notificationEmail) : undefined;
  if (notificationEmail !== undefined) await saveCompanyNotificationEmail(company, notificationEmail);
  const emailNow = notificationEmail ?? await companyNotificationEmail(company);
  if (!remove && !resetPassword && username === current.username && company === current.company && status === current.status) {
    if (body.color !== undefined) await getRawDb().prepare("INSERT INTO company_colors (company_key, color, updated_at) VALUES (?, ?, ?) ON CONFLICT(company_key) DO UPDATE SET color = excluded.color, updated_at = excluded.updated_at").bind(companyColorKey(company), color, Date.now()).run();
    return { ...summary(current), color, notificationEmail: emailNow };
  }
  const password = resetPassword ? await hashClientPassword(body.password as string) : { passwordHash: current.password_hash, passwordSalt: current.password_salt, passwordIterations: current.password_iterations };
  const algorithm = resetPassword ? "pbkdf2" : current.password_algorithm;
  const identity = resetPassword ? null : current.password_identity;
  const revision = crypto.randomUUID(), db = getRawDb(), now = Date.now();
  const operations = [];
  operations.push(db.prepare("UPDATE client_accounts SET username = ?, company = ?, status = ?, password_hash = ?, password_salt = ?, password_iterations = ?, password_algorithm = ?, password_identity = ?, session_revision = ?, deleted_at = ? WHERE username_key = ? AND session_revision = ? AND status != 'deleted'")
    .bind(renamed ? current.username : username, company, renamed ? "deleted" : status, password.passwordHash, password.passwordSalt, password.passwordIterations, algorithm, identity, revision, remove || renamed ? now : null, oldKey, body.version));
  if (!remove) operations.push(db.prepare("INSERT INTO companies (name, created_at) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM client_accounts WHERE username_key = ? AND session_revision = ?) ON CONFLICT(name) DO NOTHING").bind(company, now, oldKey, revision));
  if (renamed) operations.push(db.prepare("INSERT INTO client_accounts (username, username_key, company, status, password_hash, password_salt, password_iterations, password_algorithm, password_identity, session_revision, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM client_accounts WHERE username_key = ? AND session_revision = ? AND status = 'deleted')")
    .bind(username, newKey, company, status, password.passwordHash, password.passwordSalt, password.passwordIterations, algorithm, identity, revision, now, oldKey, revision));
  if (!remove && body.color !== undefined) operations.push(db.prepare("INSERT INTO company_colors (company_key, color, updated_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM client_accounts WHERE username_key = ? AND session_revision = ?) ON CONFLICT(company_key) DO UPDATE SET color = excluded.color, updated_at = excluded.updated_at").bind(companyColorKey(company), color, now, oldKey, revision));
  try { await db.batch(operations); } catch (error) { rethrowDuplicate(error); }
  const applied = await managedCredential(current.username);
  if (applied?.session_revision !== revision) throw new ClientAccountError("El usuario cambió. Actualiza el listado antes de editarlo.", 409);
  return remove ? null : { username, company, status: status as string, version: revision, color, notificationEmail: emailNow };
}
