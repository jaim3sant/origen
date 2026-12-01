export const CLIENT_COOKIE = "origen_cliente";

export type ClientSession = { username: string; company: string; exp: number; revision?: string };

declare global {
  var __ORIGEN_CLIENT_AUTH_SECRET__: string | undefined;
}

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64url(input: Uint8Array) {
  let binary = "";
  input.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64url(input: string) {
  const normalized = input.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function hmac(value: string) {
  const secret = globalThis.__ORIGEN_CLIENT_AUTH_SECRET__;
  if (!secret) throw new Error("Acceso de clientes no configurado");
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export async function hashClientPassword(password: string) {
  const passwordSalt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const passwordIterations = 100000;
  return { passwordSalt, passwordIterations, passwordHash: await derivePassword(password, passwordSalt, passwordIterations) };
}

async function derivePassword(password: string, salt: string, iterations: number) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: Uint8Array.from(salt.match(/.{2}/g) ?? [], byte => parseInt(byte, 16)), iterations }, key, 256,
  );
  return bytesToHex(new Uint8Array(derived));
}

export type AccountCredential = {
  username: string; company: string; password_hash: string; password_salt: string; password_iterations: number;
  // "hmac": cuentas importadas de ORIGEN_CLIENT_CREDENTIALS (v1); dependen de ORIGEN_CLIENT_AUTH_SECRET.
  password_algorithm: string; password_identity: string | null; status: string; session_revision: string;
};
export async function managedCredential(username: string) {
  const { getRawDb } = await import("../db");
  return getRawDb().prepare("SELECT username, company, password_hash, password_salt, password_iterations, password_algorithm, password_identity, status, session_revision FROM client_accounts WHERE username_key = ?")
    .bind(username.trim().toLocaleLowerCase("es")).first<AccountCredential>();
}

export async function validateClient(username: string, password: string) {
  if (typeof username !== "string" || typeof password !== "string" || username.length > 120 || password.length > 128 || !password) return null;
  const account = await managedCredential(username);
  if (!account || account.status !== "active") return null;
  const digest = account.password_algorithm === "hmac"
    ? bytesToHex(await hmac(`${account.password_identity ?? account.username}\0${password}`))
    : await derivePassword(password, account.password_salt, account.password_iterations);
  return safeEqual(digest, account.password_hash) ? { username: account.username, company: account.company, revision: account.session_revision } : null;
}

export async function createClientToken(username: string, company: string, revision = "1") {
  const session: ClientSession = { username, company, revision, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 };
  const payload = base64url(encoder.encode(JSON.stringify(session)));
  const signature = base64url(await hmac(payload));
  return `${payload}.${signature}`;
}

export async function getClientSession(request: Request): Promise<ClientSession | null> {
  const cookies = request.headers.get("cookie") ?? "";
  const raw = cookies.split(";").map((v) => v.trim()).find((v) => v.startsWith(`${CLIENT_COOKIE}=`))?.slice(CLIENT_COOKIE.length + 1);
  if (!raw) return null;
  const [payload, signature] = decodeURIComponent(raw).split(".");
  if (!payload || !signature) return null;
  const expected = base64url(await hmac(payload));
  if (!safeEqual(signature, expected)) return null;
  try {
    const session = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as ClientSession;
    if (!(session.exp > Date.now()) || typeof session.username !== "string" || typeof session.company !== "string" || !session.username || !session.company) return null;
    const account = await managedCredential(session.username);
    if (!account || (account.status !== "active" || account.company !== session.company || account.session_revision !== (session.revision ?? "1"))) return null;
    return session;
  } catch { return null; }
}
