import { ADMIN_COOKIE, adminCookie, adminSetupAvailable, createAdminToken, getAdminSession, validPin } from "../../../../lib/admin-auth";
import { authenticateAdmin } from "../../../../lib/admin-accounts";
import { clearLoginFailures, failureMessage, lockedResponse, loginLockRemaining, recordLoginFailure } from "../../../../lib/login-throttle";

const headers = { "content-type": "application/json", "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const admin = await getAdminSession(request);
  if (admin) return Response.json({ authenticated: true, admin }, { headers });
  return Response.json({ authenticated: false, setupAvailable: await adminSetupAvailable() }, { status: 401, headers });
}

// { username, password }: administrador registrado.
// { pin }: configuración inicial, solo mientras no haya administradores activos.
export async function POST(request: Request) {
  let body: { username?: unknown; password?: unknown; pin?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Solicitud inválida" }, { status: 400, headers }); }
  if (!body || typeof body !== "object") return Response.json({ error: "Solicitud inválida" }, { status: 400, headers });
  if (!globalThis.__ORIGEN_SESSION_SECRET__) return Response.json({ error: "Acceso administrativo no configurado" }, { status: 503, headers });

  const user = body.username;
  const locked = await loginLockRemaining("admin", request, user);
  if (locked) return lockedResponse(locked, headers);
  const fallo = async (base: string) => {
    const result = await recordLoginFailure("admin", request, user);
    const message = failureMessage(base, result);
    return message ? Response.json({ error: message }, { status: 401, headers }) : lockedResponse(result.lockedMs, headers);
  };

  let token: string;
  if (body.username !== undefined) {
    const account = await authenticateAdmin(body.username, body.password);
    if (!account) return fallo("Usuario o contraseña incorrectos, o acceso deshabilitado.");
    token = await createAdminToken(account.id, account.session_revision);
  } else {
    if (typeof body.pin !== "string" || !validPin(body.pin)) return fallo("Clave incorrecta.");
    if (!await adminSetupAvailable()) return Response.json({ error: "La clave de instalación ya no está habilitada. Ingresa con tu usuario y contraseña." }, { status: 401, headers });
    token = await createAdminToken(null, "setup");
  }
  await clearLoginFailures("admin", request, user);
  return new Response(JSON.stringify({ ok: true }), { headers: { ...headers, "set-cookie": adminCookie(token) } });
}

export async function DELETE() {
  return new Response(JSON.stringify({ ok: true }), { headers: { ...headers, "set-cookie": `${ADMIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` } });
}
