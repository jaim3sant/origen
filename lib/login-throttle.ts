// Bloqueo temporal tras intentos fallidos de ingreso, guardado en la base para que
// funcione igual en todas las instancias de Vercel.
//
// - Cuenta: 5 fallos con el mismo usuario desde la misma conexión bloquean ese usuario
//   15 minutos solo desde esa conexión (nadie puede bloquearle la cuenta a otro desde
//   otro lugar).
// - Conexión: 20 fallos desde la misma conexión, con cualquier usuario, la bloquean
//   15 minutos (frena a quien prueba muchos usuarios).
// Mientras hay bloqueo no se revisa la contraseña. Si la tabla no existe o la base
// falla, el ingreso sigue funcionando sin bloqueo (se registra el error).
import { getRawDb } from "../db";

export type LoginScope = "cliente" | "admin" | "chofer";

export const LOGIN_LIMITS = { perAccount: 5, perConnection: 20, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };

export function connectionOf(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || request.headers.get("x-real-ip")?.trim() || "desconocida").slice(0, 64);
}

const userKey = (user: unknown) => (typeof user === "string" && user.trim() ? user.trim().toLocaleLowerCase("es").slice(0, 120) : "clave");
const keys = (scope: LoginScope, connection: string, user: unknown) => ({
  account: `${scope}:cuenta:${connection}:${userKey(user)}`,
  connection: `${scope}:conexion:${connection}`,
});

function minutes(ms: number) {
  return Math.max(1, Math.ceil(ms / 60_000));
}

export function lockedResponse(retryAfterMs: number, headers: Record<string, string> = {}) {
  const m = minutes(retryAfterMs);
  return Response.json(
    { error: `Demasiados intentos fallidos. Espera ${m} ${m === 1 ? "minuto" : "minutos"} e inténtalo de nuevo.` },
    { status: 429, headers: { ...headers, "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } },
  );
}

/** Devuelve cuántos milisegundos falta para poder intentar, o 0 si no hay bloqueo. */
export async function loginLockRemaining(scope: LoginScope, request: Request, user: unknown, now = Date.now()) {
  const k = keys(scope, connectionOf(request), user);
  try {
    const row = await getRawDb()
      .prepare("SELECT MAX(locked_until) AS until FROM login_attempts WHERE key IN (?, ?) AND locked_until > ?")
      .bind(k.account, k.connection, now)
      .first<{ until: number | null }>();
    return row?.until ? row.until - now : 0;
  } catch (error) {
    console.error(`Bloqueo de ingreso no disponible: ${error instanceof Error ? error.message : "error"}`);
    return 0;
  }
}

/** Registra un fallo. Devuelve los intentos que le quedan a esa cuenta y si quedó bloqueada. */
export async function recordLoginFailure(scope: LoginScope, request: Request, user: unknown, now = Date.now()) {
  const k = keys(scope, connectionOf(request), user);
  const cutoff = now - LOGIN_LIMITS.windowMs, until = now + LOGIN_LIMITS.lockMs;
  const upsert = (key: string, limit: number) => getRawDb()
    .prepare(`INSERT INTO login_attempts (key, failures, window_start, locked_until) VALUES (?, 1, ?, CASE WHEN 1 >= ? THEN ? END)
      ON CONFLICT(key) DO UPDATE SET
        failures = CASE WHEN window_start < ? THEN 1 ELSE failures + 1 END,
        window_start = CASE WHEN window_start < ? THEN ? ELSE window_start END,
        locked_until = CASE WHEN (CASE WHEN window_start < ? THEN 1 ELSE failures + 1 END) >= ? THEN ? ELSE locked_until END`)
    .bind(key, now, limit, until, cutoff, cutoff, now, cutoff, limit, until);
  try {
    const db = getRawDb();
    await db.batch([
      upsert(k.account, LOGIN_LIMITS.perAccount),
      upsert(k.connection, LOGIN_LIMITS.perConnection),
      // Limpieza ocasional de registros viejos ya sin bloqueo.
      db.prepare("DELETE FROM login_attempts WHERE window_start < ? AND (locked_until IS NULL OR locked_until < ?)").bind(now - 24 * 60 * 60_000, now),
    ]);
    const row = await db.prepare("SELECT failures, locked_until FROM login_attempts WHERE key = ?").bind(k.account).first<{ failures: number; locked_until: number | null }>();
    const locked = await loginLockRemaining(scope, request, user, now);
    return { remaining: Math.max(0, LOGIN_LIMITS.perAccount - (row?.failures ?? 0)), lockedMs: locked };
  } catch (error) {
    console.error(`Bloqueo de ingreso no disponible: ${error instanceof Error ? error.message : "error"}`);
    return { remaining: LOGIN_LIMITS.perAccount, lockedMs: 0 };
  }
}

/** Tras un ingreso correcto se olvidan los fallos de esa cuenta (no los de la conexión). */
export async function clearLoginFailures(scope: LoginScope, request: Request, user: unknown) {
  try {
    await getRawDb().prepare("DELETE FROM login_attempts WHERE key = ?").bind(keys(scope, connectionOf(request), user).account).run();
  } catch (error) {
    console.error(`Bloqueo de ingreso no disponible: ${error instanceof Error ? error.message : "error"}`);
  }
}

/** Mensaje para un intento fallido: avisa cuando quedan pocos intentos o si ya se bloqueó. */
export function failureMessage(base: string, result: { remaining: number; lockedMs: number }) {
  if (result.lockedMs > 0) return null;
  if (result.remaining > 0 && result.remaining <= 2) return `${base} Te ${result.remaining === 1 ? "queda 1 intento" : `quedan ${result.remaining} intentos`} antes de un bloqueo de 15 minutos.`;
  return base;
}
