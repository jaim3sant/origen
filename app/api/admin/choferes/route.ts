import { isAdmin } from "../../../../lib/admin-auth";
import { createDriver, updateDriver, listDrivers, DriverAccountError, legacyDriverEnabled, setLegacyDriverAccess } from "../../../../lib/driver-accounts";
const headers={"Cache-Control":"private, no-store"};
export async function GET(request:Request) {
  if(!(await isAdmin(request)))return Response.json({error:"Acceso no autorizado"},{status:401,headers});
  try{return Response.json({choferes:await listDrivers(),legacyEnabled:await legacyDriverEnabled()},{headers})}catch{return Response.json({error:"No se pudieron cargar los choferes. Reintenta."},{status:500,headers})}
}
async function write(request:Request,action:"create"|"update"|"remove") {
  if(!(await isAdmin(request)))return Response.json({error:"Acceso no autorizado"},{status:401,headers});
  try{
    const body=await request.json();
    if(!body || typeof body!=="object" || Array.isArray(body))throw new DriverAccountError("Solicitud inválida.");
    if(action==="update" && body.action==="legacy")return Response.json({ok:true,legacyEnabled:await setLegacyDriverAccess(body.enabled)},{headers});
    const chofer=action==="create"?await createDriver(body):await updateDriver(body,action==="remove");
    return Response.json({ok:true,chofer},{status:action==="create"?201:200,headers});
  }catch(error){const status=error instanceof DriverAccountError?error.status:error instanceof SyntaxError?400:500;return Response.json({error:error instanceof DriverAccountError?error.message:status===400?"Solicitud inválida.":"No se pudo guardar el chofer. Reintenta."},{status,headers})}
}
export async function POST(r:Request){return write(r,"create")}
export async function PATCH(r:Request){return write(r,"update")}
export async function DELETE(r:Request){return write(r,"remove")}
