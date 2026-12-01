import { isAdmin } from "../../../../lib/admin-auth";
import { listRegistrations, reviewRegistration } from "../../../../lib/client-registration-store";
import { ClientAccountError } from "../../../../lib/client-accounts";
export async function GET(request: Request) {
 if(!(await isAdmin(request)))return Response.json({error:"Acceso no autorizado"},{status:401});
 try{return Response.json({registros:await listRegistrations()},{headers:{"cache-control":"private, no-store"}});}catch{return Response.json({error:"No se pudieron cargar las solicitudes."},{status:500});}
}
export async function PATCH(request: Request) {
 if(!(await isAdmin(request)))return Response.json({error:"Acceso no autorizado"},{status:401});
 try{const body=await request.json();if(!body || typeof body!=="object" || Array.isArray(body))throw new SyntaxError();return Response.json(await reviewRegistration(body),{headers:{"cache-control":"private, no-store"}});}
 catch(e){return Response.json({error:e instanceof ClientAccountError?e.message:e instanceof SyntaxError?"Solicitud inválida.":"No se pudo revisar la solicitud. Actualiza el listado antes de reintentar."},{status:e instanceof ClientAccountError?e.status:e instanceof SyntaxError?400:500});}
}
