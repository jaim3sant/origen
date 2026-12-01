export const DRIVER_COOKIE = "origen_driver";
import { getRawDb } from "../db";
import { legacyDriverEnabled } from "./driver-accounts";

declare global {
  var __ORIGEN_DRIVER_PIN__: string | undefined;
  var __ORIGEN_DRIVER_SESSION_SECRET__: string | undefined;
}

function cookieValue(request: Request, name: string) {
  const cookies = request.headers.get("cookie") ?? "";
  return cookies.split(";").map((v) => v.trim()).find((v) => v.startsWith(`${name}=`))?.slice(name.length + 1);
}

export async function getDriverSession(request: Request) {
  const expected = globalThis.__ORIGEN_DRIVER_SESSION_SECRET__;
  const raw=cookieValue(request,DRIVER_COOKIE);
  if (!expected || !raw) return null;
  if (raw===encodeURIComponent(expected)) return await legacyDriverEnabled() ? { id:null, name:"Chofer", username:null, legacy:true } : null;
  try {
    const [tag,payload,signature]=decodeURIComponent(raw).split(".");
    if(tag!=="v1" || !payload || !signature)return null;
    const verified=await sign(payload);
    if(signature.length!==verified.length)return null;
    let diff=0;for(let i=0;i<signature.length;i++)diff|=signature.charCodeAt(i)^verified.charCodeAt(i);
    if(diff)return null;
    const decoded=JSON.parse(atob(payload.replace(/-/g,"+").replace(/_/g,"/")));
    if(!Number.isInteger(decoded.id) || !Number.isFinite(decoded.exp) || decoded.exp<=Date.now() || typeof decoded.revision!=="string")return null;
    const row=await getRawDb().prepare("SELECT id,name,username,status,session_revision FROM driver_accounts WHERE id = ?").bind(decoded.id).first<{id:number;name:string;username:string;status:string;session_revision:string}>();
    if(!row || row.status!=="active" || row.session_revision!==decoded.revision)return null;
    return {id:row.id,name:row.name,username:row.username,legacy:false};
  } catch{return null;}
}
export async function isDriver(request: Request) { return Boolean(await getDriverSession(request)); }
const encode=(s:string)=>btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
async function sign(payload:string) {
  const secret=globalThis.__ORIGEN_DRIVER_SESSION_SECRET__;
  if(!secret)throw new Error("Acceso de choferes no configurado");
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const bytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload)));
  return encode(String.fromCharCode(...bytes));
}
export async function createDriverToken(id:number,revision:string) {
  const payload=encode(JSON.stringify({id,revision,exp:Date.now()+12*60*60*1000}));
  return `v1.${payload}.${await sign(payload)}`;
}

export function validDriverPin(pin: string) {
  const expected = globalThis.__ORIGEN_DRIVER_PIN__ ?? "";
  if (!pin || pin.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < pin.length; i++) mismatch |= pin.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}
