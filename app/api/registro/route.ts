import { submitRegistration } from "../../../lib/client-registration-store";
import { ClientAccountError } from "../../../lib/client-accounts";
import { creationHash } from "../../../lib/creation-dedup";
export async function POST(request: Request) {
 try {
  const text=await request.text();if(text.length>32768)return Response.json({error:"La ficha es demasiado extensa."},{status:413});
  const body=JSON.parse(text);if(!body || typeof body!=="object" || Array.isArray(body))throw new SyntaxError();
  // Vercel fija x-real-ip con la IP del visitante (antes cf-connecting-ip en Cloudflare).
  const ip=request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const originHash=ip?await creationHash([globalThis.__ORIGEN_CLIENT_AUTH_SECRET__,ip]):null;
  const result=await submitRegistration(body,originHash);
  return Response.json(result,{status:result.reused?200:201,headers:{"cache-control":"no-store"}});
 }catch(error){return Response.json({error:error instanceof ClientAccountError?error.message:error instanceof SyntaxError?"Solicitud inválida.":"No se pudo enviar la ficha. Tus datos siguen en el formulario; vuelve a intentarlo."},{status:error instanceof ClientAccountError?error.status:error instanceof SyntaxError?400:500});}
}
