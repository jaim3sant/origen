import { DRIVER_COOKIE, getDriverSession, createDriverToken, validDriverPin } from "../../../../lib/driver-auth";
import { authenticateDriver, legacyDriverEnabled } from "../../../../lib/driver-accounts";
import { clearLoginFailures, failureMessage, lockedResponse, loginLockRemaining, recordLoginFailure } from "../../../../lib/login-throttle";

export async function GET(request: Request) {
  const chofer=await getDriverSession(request);
  return chofer ? Response.json({ ok: true, chofer },{headers:{"Cache-Control":"private, no-store"}}) : Response.json({ error: "Acceso no autorizado" }, { status: 401 });
}

export async function POST(request: Request) {
  let body;
  try {body=await request.json();}catch{return Response.json({error:"Solicitud inválida"},{status:400})}
  if(!body || typeof body!=="object" || Array.isArray(body))return Response.json({error:"Solicitud inválida"},{status:400});
  const secret = globalThis.__ORIGEN_DRIVER_SESSION_SECRET__;
  if (!secret) return Response.json({ error: "Acceso no configurado" }, { status: 503 });
  const user=body.username;
  const locked=await loginLockRemaining("chofer",request,user);
  if(locked)return lockedResponse(locked);
  const fallo=async(base:string)=>{
    const result=await recordLoginFailure("chofer",request,user);
    const message=failureMessage(base,result);
    return message?Response.json({error:message},{status:401}):lockedResponse(result.lockedMs);
  };
  let token=secret;
  if(body.username!==undefined){
    const account=await authenticateDriver(body.username,body.password);
    if(!account)return fallo("Usuario o contraseña incorrectos, o acceso deshabilitado.");
    token=await createDriverToken(account.id,account.session_revision);
  }else {
    if(typeof body.pin!=="string" || !validDriverPin(body.pin))return fallo("Clave incorrecta.");
    if(!await legacyDriverEnabled())return Response.json({error:"La clave compartida está desactivada. Ingresa con tu usuario y contraseña."},{status:401});
  }
  await clearLoginFailures("chofer",request,user);
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "Cache-Control":"private, no-store", "set-cookie": `${DRIVER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200` } });
}

export async function DELETE() {
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": `${DRIVER_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } });
}
