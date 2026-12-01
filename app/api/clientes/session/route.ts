import { CLIENT_COOKIE, createClientToken, getClientSession, validateClient } from "../../../../lib/client-auth";
import { clearLoginFailures, failureMessage, lockedResponse, loginLockRemaining, recordLoginFailure } from "../../../../lib/login-throttle";

export async function GET(request: Request) {
  const session = await getClientSession(request);
  return session ? Response.json({ authenticated: true, username: session.username, company: session.company }) : Response.json({ authenticated: false }, { status: 401 });
}

export async function POST(request: Request) {
  const { username = "", password = "" } = await request.json() as { username?: string; password?: string };
  const locked = await loginLockRemaining("cliente", request, username);
  if (locked) return lockedResponse(locked);
  const credential = await validateClient(username, password);
  if (!credential) {
    const result = await recordLoginFailure("cliente", request, username);
    const message = failureMessage("Usuario o contraseña incorrectos.", result);
    return message ? Response.json({ error: message }, { status: 401 }) : lockedResponse(result.lockedMs);
  }
  await clearLoginFailures("cliente", request, username);
  const token = await createClientToken(credential.username, credential.company, credential.revision);
  return new Response(JSON.stringify({ ok: true, username: credential.username }), {
    headers: { "content-type": "application/json", "set-cookie": `${CLIENT_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800` },
  });
}

export async function DELETE() {
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": `${CLIENT_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` } });
}
