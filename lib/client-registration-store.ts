import { getRawDb } from "../db";
import { creationHash } from "./creation-dedup";
import { validateRegistration, type RegistrationData } from "./registration-fields";
import { ClientAccountError, companyNotificationEmail, createClientAccount } from "./client-accounts";
import { parseEmailList } from "./email";
export type RegistrationRow = { id: number; ruc: string; company: string; data: string; status: string; review_note: string; approved_username: string | null; created_at: number; reviewed_at: number | null };
export async function submitRegistration(body: { data?: unknown; requestId?: unknown; website?: unknown }, originHash: string | null) {
 if (body.website) throw new ClientAccountError("No se pudo enviar el registro.",400);
 if(typeof body.requestId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(body.requestId)) throw new ClientAccountError("Actualiza la página y vuelve a enviar la ficha.",400);
 let data: RegistrationData;
 try {data=validateRegistration(body.data);} catch(e){throw new ClientAccountError(e instanceof Error?e.message:"Revisa los datos de la ficha.",400);}
 const db=getRawDb(),fingerprint=await creationHash(data);
 const previous=await db.prepare("SELECT id, fingerprint FROM client_registrations WHERE submission_key = ?").bind(body.requestId).first<{id:number;fingerprint:string}>();
 if(previous){if(previous.fingerprint!==fingerprint)throw new ClientAccountError("La ficha cambió. Reenvíala desde el formulario.",409);return {reference:`REG-${String(previous.id).padStart(6,"0")}`,reused:true};}
 if(originHash){const count=await db.prepare("SELECT count(*) AS n FROM client_registrations WHERE origin_hash = ? AND created_at > ?").bind(originHash,Date.now()-3600000).first<{n:number}>();if((count?.n??0)>=10)throw new ClientAccountError("Se alcanzó el límite de registros. Intenta más tarde.",429);}
 try {
  const row=await db.prepare("INSERT INTO client_registrations (submission_key,fingerprint,ruc,company,data,origin_hash,created_at) VALUES (?,?,?,?,?,?,?) RETURNING id")
   .bind(body.requestId,fingerprint,data.ruc,data.tradeName,JSON.stringify(data),originHash,Date.now()).first<{id:number}>();
  return {reference:`REG-${String(row!.id).padStart(6,"0")}`,reused:false};
 }catch(e){
  if(e instanceof Error && /unique.*submission_key/i.test(e.message)){const found=await db.prepare("SELECT id, fingerprint FROM client_registrations WHERE submission_key = ?").bind(body.requestId).first<{id:number;fingerprint:string}>();if(found?.fingerprint===fingerprint)return {reference:`REG-${String(found.id).padStart(6,"0")}`,reused:true};}
  if(e instanceof Error && /unique/i.test(e.message))throw new ClientAccountError("Ya existe una solicitud pendiente para este RUC. Contacta a Origen para su revisión.",409);
  throw e;
 }
}
export async function listRegistrations() {
 const {results}=await getRawDb().prepare("SELECT id,ruc,company,data,status,review_note,approved_username,created_at,reviewed_at FROM client_registrations ORDER BY created_at DESC,id DESC LIMIT 200").all<RegistrationRow>();
 return results.map(row=>({...row,data:JSON.parse(row.data) as RegistrationData}));
}
export async function reviewRegistration(body: {id?:unknown;action?:unknown;note?:unknown;username?:unknown;password?:unknown;color?:unknown}) {
 if(!Number.isSafeInteger(body.id) || Number(body.id)<1 || !["approve","reject"].includes(String(body.action)))throw new ClientAccountError("Selecciona una solicitud válida.",400);
 if(body.note!==undefined && (typeof body.note!=="string" || body.note.length>1500))throw new ClientAccountError("La nota interna debe tener hasta 1500 caracteres.",400);
 const db=getRawDb(),row=await db.prepare("SELECT * FROM client_registrations WHERE id = ?").bind(body.id).first<RegistrationRow>();
 if(!row)throw new ClientAccountError("Solicitud no encontrada.",404);
 if(row.status!=="pending")throw new ClientAccountError("Esta solicitud ya fue revisada. Actualiza el listado.",409);
 if(body.action==="reject") {
  const updated=await db.prepare("UPDATE client_registrations SET status = 'rejected', review_note = ?, reviewed_at = ? WHERE id = ? AND status = 'pending' RETURNING id").bind(body.note??"",Date.now(),body.id).first();
  if(!updated)throw new ClientAccountError("Esta solicitud ya fue revisada.",409);
  return {status:"rejected"};
 }
 // El correo de contacto del registro pasa a ser el de avisos si la empresa aún no tiene uno.
 let contactEmail="";
 try{contactEmail=parseEmailList(String(JSON.parse(row.data).contactEmail??""),5).join(", ");}catch{contactEmail="";}
 const useContactEmail=contactEmail!=="" && !(await companyNotificationEmail(row.company));
 const account=await createClientAccount({company:row.company,username:body.username,password:body.password,...(body.color!==undefined?{color:body.color}:{}),...(useContactEmail?{notificationEmail:contactEmail}:{})},row.id, typeof body.note==="string"?body.note:"");

 return {status:"approved",cliente:account};
}
