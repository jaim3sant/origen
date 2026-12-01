import { getRawDb } from "../db";
import { safeEqual } from "./passwords";

export const ADMIN_COOKIE = "origen_admin";
export const ADMIN_SESSION_SECONDS = 12 * 60 * 60;

declare global {
  var __ORIGEN_ADMIN_PIN__: string | undefined;
  var __ORIGEN_SESSION_SECRET__: string | undefined;
  var __ORIGEN_REPAIR_TOKEN__: string | undefined;
}

// Sesión firmada (HMAC con ORIGEN_SESSION_SECRET) que identifica al administrador.
// "setup" es la sesión de configuración inicial abierta con ORIGEN_ADMIN_PIN: solo
// vale mientras no exista ningún administrador activo en la base.
export type AdminSession = { id: number | null; name: string; username: string | null; setup: boolean };
type TokenPayload = { id: number | null; revision: string; exp: number };
const SETUP_REVISION = "setup";

export function isRepairAuthorized(request: Request) {
  const expected = globalThis.__ORIGEN_REPAIR_TOKEN__;
  const supplied = request.headers.get("x-origen-repair-token");
  return Boolean(expected && supplied && safeEqual(supplied, expected));
}

function cookieValue(request: Request, name: string) {
  const cookies = request.headers.get("cookie") ?? "";
  return cookies.split(";").map((v) => v.trim()).find((v) => v.startsWith(`${name}=`))?.slice(name.length + 1);
}

const encode = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const decode = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));

async function sign(payload: string) {
  const secret = globalThis.__ORIGEN_SESSION_SECRET__;
  if (!secret) throw new Error("Acceso administrativo no configurado");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return encode(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)))));
}

export async function createAdminToken(id: number | null, revision: string) {
  const payload = encode(JSON.stringify({ id, revision: id === null ? SETUP_REVISION : revision, exp: Date.now() + ADMIN_SESSION_SECONDS * 1000 } satisfies TokenPayload));
  return `v1.${payload}.${await sign(payload)}`;
}

export function adminCookie(token: string) {
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ADMIN_SESSION_SECONDS}`;
}

export async function hasActiveAdmins() {
  return Boolean(await getRawDb().prepare("SELECT id FROM admin_accounts WHERE status = 'active' LIMIT 1").first());
}

// El PIN solo sirve para crear el primer administrador (o si todos quedaron inactivos).
export async function adminSetupAvailable() {
  return Boolean(globalThis.__ORIGEN_ADMIN_PIN__) && !await hasActiveAdmins();
}

export async function getAdminSession(request: Request): Promise<AdminSession | null> {
  if (!globalThis.__ORIGEN_SESSION_SECRET__) return null;
  const raw = cookieValue(request, ADMIN_COOKIE);
  if (!raw) return null;
  let payload: TokenPayload;
  try {
    const [tag, body, signature] = decodeURIComponent(raw).split(".");
    if (tag !== "v1" || !body || !signature || !safeEqual(signature, await sign(body))) return null;
    payload = JSON.parse(decode(body));
  } catch { return null; }
  if (!Number.isFinite(payload.exp) || payload.exp <= Date.now() || typeof payload.revision !== "string") return null;
  if (payload.id === null) {
    return payload.revision === SETUP_REVISION && await adminSetupAvailable()
      ? { id: null, name: "Configuración inicial", username: null, setup: true } : null;
  }
  if (!Number.isInteger(payload.id)) return null;
  const row = await getRawDb().prepare("SELECT id, name, username, status, session_revision FROM admin_accounts WHERE id = ?")
    .bind(payload.id).first<{ id: number; name: string; username: string; status: string; session_revision: string }>();
  if (!row || row.status !== "active" || row.session_revision !== payload.revision) return null;
  return { id: row.id, name: row.name, username: row.username, setup: false };
}

export async function isAdmin(request: Request) {
  return Boolean(await getAdminSession(request));
}

export function validPin(pin: string) {
  const expected = globalThis.__ORIGEN_ADMIN_PIN__ ?? "";
  return Boolean(pin && expected) && safeEqual(pin, expected);
}
