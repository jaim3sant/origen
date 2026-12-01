import { getRawDb } from "../db";
import { hashClientPassword } from "./client-auth";

export class DriverAccountError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export type DriverAccountRow = { id: number; name: string; username: string; username_key: string; password_hash: string; password_salt: string; password_iterations: number; status: string; session_revision: string };
export const driverSummary = (r: Pick<DriverAccountRow, "id"|"name"|"username"|"status"|"session_revision">) => ({ id:r.id, name:r.name, username:r.username, status:r.status, version:r.session_revision });
function fields(body: Record<string, unknown>) {
  if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 120) throw new DriverAccountError("Escribe el nombre del chofer, entre 2 y 120 caracteres.");
  if (typeof body.username !== "string" || !/^[a-zA-Z0-9._@-]{3,80}$/.test(body.username.trim())) throw new DriverAccountError("El usuario debe tener entre 3 y 80 caracteres: letras, números, punto, guion, guion bajo o @.");
  return { name:body.name.trim(), username:body.username.trim(), key:body.username.trim().toLocaleLowerCase("es") };
}
function password(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length < 8 || value.length > 128 || !value.trim()) throw new DriverAccountError("La contraseña debe tener entre 8 y 128 caracteres.");
}
function duplicate(error: unknown): never {
  if (error instanceof Error && /unique.*driver_accounts.username_key/i.test(error.message)) throw new DriverAccountError("Ese usuario de chofer ya existe. Elige otro.",409);
  throw error;
}
export async function listDrivers() {
  const { results } = await getRawDb().prepare("SELECT id,name,username,status,session_revision FROM driver_accounts WHERE status != 'deleted' ORDER BY name,id").all<DriverAccountRow>();
  return results.map(driverSummary);
}
export async function legacyDriverEnabled() {
  const row=await getRawDb().prepare("SELECT legacy_enabled FROM driver_access_settings WHERE id = 1").first<{legacy_enabled:number}>();
  return row?.legacy_enabled !== 0;
}
export async function setLegacyDriverAccess(enabled: unknown) {
  if(typeof enabled!=="boolean")throw new DriverAccountError("Selecciona un estado de acceso válido.");
  if(!enabled){const active=await getRawDb().prepare("SELECT id FROM driver_accounts WHERE status='active' LIMIT 1").first();if(!active)throw new DriverAccountError("Crea al menos un chofer activo antes de retirar la clave compartida.",409);}
  await getRawDb().prepare("INSERT INTO driver_access_settings(id,legacy_enabled) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET legacy_enabled=excluded.legacy_enabled").bind(enabled?1:0).run();
  return enabled;
}
export async function createDriver(body: Record<string, unknown>) {
  const value=fields(body); password(body.password);
  const hash=await hashClientPassword(body.password), revision=crypto.randomUUID(), now=Date.now();
  try {
    const row=await getRawDb().prepare("INSERT INTO driver_accounts(name,username,username_key,password_hash,password_salt,password_iterations,status,session_revision,created_at,updated_at) VALUES (?,?,?,?,?,?,'active',?,?,?) RETURNING id,name,username,status,session_revision")
      .bind(value.name,value.username,value.key,hash.passwordHash,hash.passwordSalt,hash.passwordIterations,revision,now,now).first<DriverAccountRow>();
    if (!row) throw new Error("No se pudo crear el chofer");
    return driverSummary(row);
  } catch(error) { duplicate(error); }
}
export async function updateDriver(body: Record<string, unknown>, remove=false) {
  if (!Number.isInteger(body.id) || typeof body.version!=="string") throw new DriverAccountError("Actualiza el listado antes de editar el chofer.",409);
  const db=getRawDb();
  const current=await db.prepare("SELECT * FROM driver_accounts WHERE id = ? AND status != 'deleted'").bind(body.id).first<DriverAccountRow>();
  if (!current) throw new DriverAccountError("Chofer no encontrado.",404);
  if (current.session_revision!==body.version) throw new DriverAccountError("El chofer cambió. Actualiza el listado antes de editarlo.",409);
  const value=remove?{name:current.name,username:current.username,key:current.username_key}:fields(body);
  const status=remove?"deleted":body.status;
  if (!["active","inactive","blocked","deleted"].includes(String(status)) || (!remove && status==="deleted")) throw new DriverAccountError("Estado inválido.");
  const reset=!remove && body.password!==undefined && body.password!=="";
  if(reset)password(body.password);
  const hash=reset?await hashClientPassword(body.password as string):{passwordHash:current.password_hash,passwordSalt:current.password_salt,passwordIterations:current.password_iterations};
  try {
    const row=await db.prepare("UPDATE driver_accounts SET name=?,username=?,username_key=?,status=?,password_hash=?,password_salt=?,password_iterations=?,session_revision=?,updated_at=? WHERE id=? AND session_revision=? AND status!='deleted' RETURNING id,name,username,status,session_revision")
      .bind(value.name,value.username,value.key,status,hash.passwordHash,hash.passwordSalt,hash.passwordIterations,crypto.randomUUID(),Date.now(),current.id,body.version).first<DriverAccountRow>();
    if(!row)throw new DriverAccountError("El chofer cambió. Actualiza el listado.",409);
    return remove?null:driverSummary(row);
  } catch(error) { duplicate(error); }
}

export async function authenticateDriver(username: unknown, value: unknown) {
  if(typeof username!=="string" || typeof value!=="string" || username.length>80 || value.length>128 || !value)return null;
  const row=await getRawDb().prepare("SELECT * FROM driver_accounts WHERE username_key = ?").bind(username.trim().toLocaleLowerCase("es")).first<DriverAccountRow>();
  if(!row || row.status!=="active")return null;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(value),"PBKDF2",false,["deriveBits"]);
  const salt=Uint8Array.from(row.password_salt.match(/.{2}/g)??[],x=>parseInt(x,16));
  const derived=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations:row.password_iterations},key,256);
  const hash=Array.from(new Uint8Array(derived),x=>x.toString(16).padStart(2,"0")).join("");
  let mismatch=hash.length^row.password_hash.length;
  for(let i=0;i<hash.length;i++)mismatch|=hash.charCodeAt(i)^row.password_hash.charCodeAt(i);
  return mismatch===0?row:null;
}
