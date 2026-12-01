import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createClientToken } from '../lib/client-auth.ts';
import { createHmac } from 'node:crypto';
import { adminCookie, seedAdmin, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker }=await import('./helpers/app.mjs');
const db=new DatabaseSync(':memory:');
seedAdmin(db);
db.exec("CREATE TABLE routing_state(id INTEGER PRIMARY KEY,revision TEXT NOT NULL,data TEXT NOT NULL)");
db.exec(`CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY,creation_key TEXT,creation_fingerprint TEXT,guide_code TEXT,tracking_token TEXT,company TEXT,delivery_point TEXT,delivery_address TEXT,boxes INTEGER,boxes_delivered INTEGER,scheduled_at TEXT,notes TEXT,service_type TEXT,creation_source TEXT,status TEXT,delivered_at INTEGER,created_at INTEGER,updated_at INTEGER,sheet_sync_pending INTEGER DEFAULT 0,sheet_sync_attempts INTEGER DEFAULT 0,sheet_last_attempt_at INTEGER,sheet_sync_operations TEXT DEFAULT '[]',sheet_sync_observability TEXT DEFAULT '[]',sheet_sync_lock_token TEXT,sheet_sync_lock_until INTEGER);
 CREATE TABLE guide_deletion_audit(guide_code TEXT PRIMARY KEY);
 INSERT INTO guide_deletion_audit VALUES ('ORI-2026-000149');
 INSERT INTO delivery_requests(id,guide_code,tracking_token,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,created_at,updated_at) VALUES (1,'ORI-2030-000001','driver-account-test-tracking-token','Empresa A','Destino','Calle',2,'2030-12-30T10:00','','En ruta',1,1);`);
for(const f of ['0013_dizzy_aqueduct.sql','0014_amusing_warpath.sql','0015_famous_living_mummy.sql','0017_nappy_gambit.sql','0018_cool_changeling.sql','0019_moaning_taskmaster.sql'])db.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));
const writes=[];
db.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]){return {bind(...v){return prepared(sql,v)},async first(){if(!/^\s*select\b/i.test(sql))writes.push(sql);return db.prepare(sql).get(...args)??null},async run(){writes.push(sql);const r=db.prepare(sql).run(...args);return{success:true,meta:{changes:Number(r.changes)}}},async all(){return{results:db.prepare(sql).all(...args)}},async raw(){const s=db.prepare(sql);s.setReturnArrays(true);return s.all(...args)}}}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin-drivers',ORIGEN_DRIVER_PIN:'542169',ORIGEN_DRIVER_SESSION_SECRET:'test-shared-driver-session',ORIGEN_CLIENT_AUTH_SECRET:'test-client-drivers'};
const admin=adminCookie('test-admin-drivers');
async function request(url,method='GET',body,cookie=admin){
 const management=url.startsWith('/api/admin/choferes')||url.startsWith('/api/choferes/session');
 const before=writes.length,pending=[];
 const ctx={waitUntil(p){if(management)throw new Error('Account management must not run Sheets recovery');pending.push(p.catch(()=>{}))},passThroughOnException(){}};
 const r=await worker.fetch(new Request('http://localhost'+url,{method,headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);
 await Promise.all(pending);
 if(management)assert.ok(writes.slice(before).every(sql=>/driver_accounts|driver_access_settings|login_attempts/.test(sql)),'account actions must never mutate guides, photos, clients, or Sheets queues');
 return r;
}
const account={name:'Juan Prueba',username:'chofer.juan',password:'Clave-Prueba-2030'};
let chofer,driverCookie;
async function login(username=account.username,password=account.password){return request('/api/choferes/session','POST',{username,password},'')}
test('only administrators can create or manage driver accounts',async()=>{
 globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;
 const client=await createClientToken('client','Empresa A');
 for(const cookie of ['',`origen_cliente=${client}`,'origen_driver=test-shared-driver-session']){
  for(const method of ['GET','POST','PATCH','DELETE'])assert.equal((await request('/api/admin/choferes',method,method==='GET'?undefined:account,cookie)).status,401);
 }
 assert.equal((await request('/api/admin/choferes','PATCH',{action:'legacy',enabled:false})).status,409);
});
test('create, duplicate validation, safe summaries and signed individual login',async()=>{
 const r=await request('/api/admin/choferes','POST',account);assert.equal(r.status,201,await r.clone().text());chofer=(await r.json()).chofer;
 const stored=db.prepare('SELECT * FROM driver_accounts WHERE id=?').get(chofer.id);assert.notEqual(stored.password_hash,account.password);assert.equal(stored.password_hash.length,64);assert.equal(stored.password_salt.length,32);
 const list=await request('/api/admin/choferes');const text=await list.text();assert.ok(!text.includes('password'));assert.ok(!text.includes(stored.password_hash));assert.ok(text.includes(chofer.username));
 assert.equal((await request('/api/admin/choferes','POST',{...account,username:account.username.toUpperCase()})).status,409);
 assert.equal((await login(account.username,'incorrecta')).status,401);
 const signed=await login(account.username.toUpperCase());assert.equal(signed.status,200);driverCookie=signed.headers.get('set-cookie').split(';')[0];assert.ok(!driverCookie.includes(env.ORIGEN_DRIVER_SESSION_SECRET));
 assert.equal((await request('/api/choferes/session','GET',undefined,driverCookie)).status,200);
});
test('individual users keep the driver role, operational access, and mandatory photo',async()=>{
 const r=await request('/api/agenda?desde=2030-12-30&hasta=2030-12-30','GET',undefined,driverCookie);assert.equal(r.status,200);assert.equal((await r.json()).guias.length,1);
 assert.equal((await request('/api/guias','GET',undefined,driverCookie)).status,401);
 assert.equal((await request('/api/admin/clientes','GET',undefined,driverCookie)).status,401);
 assert.equal((await request('/api/admin/choferes','POST',account,driverCookie)).status,401);
 const delivery=await request('/api/agenda','PATCH',{id:1,nextStatus:'Entregada'},driverCookie);assert.equal(delivery.status,400);assert.match((await delivery.json()).error,/foto/i);
 assert.equal(db.prepare('SELECT status FROM delivery_requests WHERE id=1').get().status,'En ruta');
 const forged=driverCookie.slice(0,-1)+(driverCookie.endsWith('a')?'b':'a');assert.equal((await request('/api/choferes/session','GET',undefined,forged)).status,401);
});
test('inactivation revokes existing sessions immediately; stale edits cannot overwrite a newer change',async()=>{
 const r=await request('/api/admin/choferes','PATCH',{...chofer,status:'inactive'});assert.equal(r.status,200);const updated=(await r.json()).chofer;
 assert.equal((await request('/api/agenda','GET',undefined,driverCookie)).status,401);assert.equal((await login()).status,401);
 assert.equal((await request('/api/admin/choferes','PATCH',{...chofer,status:'active'})).status,409);
 const active=await request('/api/admin/choferes','PATCH',{...updated,status:'active'});chofer=(await active.json()).chofer;assert.equal(active.status,200);
 const signed=await login();driverCookie=signed.headers.get('set-cookie').split(';')[0];
});
test('password reset preserves guides and revokes the old password and session',async()=>{
 const r=await request('/api/admin/choferes','PATCH',{...chofer,password:'Nueva-Clave-2030'});assert.equal(r.status,200);chofer=(await r.json()).chofer;
 assert.equal((await request('/api/choferes/session','GET',undefined,driverCookie)).status,401);assert.equal((await login()).status,401);
 const signed=await login(account.username,'Nueva-Clave-2030');assert.equal(signed.status,200);driverCookie=signed.headers.get('set-cookie').split(';')[0];
 assert.equal(db.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,1);
});
test('shared access is preserved by default and can be explicitly disabled without affecting named drivers',async()=>{
 assert.equal((await request('/api/choferes/session','POST',{pin:env.ORIGEN_DRIVER_PIN},'')).status,200);
 assert.equal((await request('/api/admin/choferes','PATCH',{action:'legacy',enabled:false})).status,200);
 assert.equal((await request('/api/choferes/session','POST',{pin:env.ORIGEN_DRIVER_PIN},'')).status,401);
 assert.equal((await request('/api/agenda','GET',undefined,'origen_driver=test-shared-driver-session')).status,401);
 assert.equal((await request('/api/choferes/session','GET',undefined,driverCookie)).status,200);
});
test('expired individual sessions are rejected',async()=>{
 const payload=Buffer.from(JSON.stringify({id:chofer.id,revision:chofer.version,exp:Date.now()-1000})).toString('base64url');
 const expired=`v1.${payload}.${createHmac('sha256',env.ORIGEN_DRIVER_SESSION_SECRET).update(payload).digest('base64url')}`;
 assert.equal((await request('/api/choferes/session','GET',undefined,`origen_driver=${expired}`)).status,401);
});
test('blocked and deleted users lose access without removing any operational data',async()=>{
 const blocked=await request('/api/admin/choferes','PATCH',{...chofer,status:'blocked'});chofer=(await blocked.json()).chofer;
 assert.equal((await request('/api/choferes/session','GET',undefined,driverCookie)).status,401);
 assert.equal((await request('/api/admin/choferes','DELETE',{id:chofer.id,version:chofer.version})).status,200);
 assert.equal((await login(account.username,'Nueva-Clave-2030')).status,401);
 assert.equal((await (await request('/api/admin/choferes')).json()).choferes.length,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,1);
});
test('invalid credentials and user fields cannot create records',async()=>{
 for(const patch of [{name:''},{username:'x y'},{password:'123'},{status:'bad',name:3}])assert.equal((await request('/api/admin/choferes','POST',{...account,username:'other.user',...patch})).status,400);
 assert.equal((await request('/api/choferes/session','POST',{pin:123},'')).status,401);
});
