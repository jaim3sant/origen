import { emptyRegistration } from '../lib/registration-fields.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHmac, pbkdf2Sync } from 'node:crypto';
import { createClientToken } from '../lib/client-auth.ts';
import { adminCookie, seedAdmin, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec("CREATE TABLE driver_access_settings(id INTEGER PRIMARY KEY,legacy_enabled INTEGER NOT NULL DEFAULT 1)");
sqlite.exec(`CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, creation_key TEXT UNIQUE, creation_fingerprint TEXT, guide_code TEXT, tracking_token TEXT,
 company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, boxes_delivered INTEGER,
 scheduled_at TEXT, notes TEXT, service_type TEXT, creation_source TEXT, status TEXT DEFAULT 'Solicitada', delivered_at INTEGER,
 created_at INTEGER, updated_at INTEGER, sheet_sync_pending INTEGER DEFAULT 0, sheet_sync_attempts INTEGER DEFAULT 0,
 sheet_last_attempt_at INTEGER, sheet_sync_operations TEXT DEFAULT '[]', sheet_sync_observability TEXT DEFAULT '[]',
 sheet_sync_lock_token TEXT, sheet_sync_lock_until INTEGER);
 CREATE TABLE companies(id INTEGER PRIMARY KEY, name TEXT UNIQUE, created_at INTEGER, notification_email TEXT NOT NULL DEFAULT '');
 CREATE TABLE guide_creation_receipts(creation_key TEXT PRIMARY KEY, guide_id INTEGER);
 CREATE TABLE guide_deletion_audit(guide_code TEXT PRIMARY KEY);
 INSERT INTO guide_deletion_audit VALUES ('ORI-2026-000149');`);
sqlite.exec(readFileSync(new URL('../drizzle/0013_dizzy_aqueduct.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0014_amusing_warpath.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0015_famous_living_mummy.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0016_dashing_zaladane.sql',import.meta.url),'utf8'));
// Cuenta importada desde ORIGEN_CLIENT_CREDENTIALS: su usuario sigue reservado.
sqlite.prepare("INSERT INTO client_accounts (username,username_key,company,password_hash,password_salt,password_iterations,password_algorithm,password_identity,created_at) VALUES ('LegacyClient','legacyclient','Empresa anterior',?,'',0,'hmac','LegacyClient',1)").run(createHmac('sha256','test-client').update('LegacyClient\0Anterior-123').digest('hex'));
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 return {bind(...values){return prepared(sql,values)},async run(){sqlite.prepare(sql).run(...args);return {success:true}},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared, async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(const stmt of statements)results.push(await stmt.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin',ORIGEN_DRIVER_SESSION_SECRET:'test-driver',ORIGEN_CLIENT_AUTH_SECRET:'test-client'};
let backgroundTasks = 0;
const ctx={waitUntil(p){backgroundTasks++;p.catch(()=>{})},passThroughOnException(){}};
const admin=adminCookie('test-admin');
function call(path,method='GET',body,cookie=admin){return worker.fetch(new Request(`http://localhost${path}`,{method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);}
let transactionTail=Promise.resolve();
env.DB.batch=statements=>{const result=transactionTail.then(async()=>{sqlite.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}});transactionTail=result.catch(()=>{});return result;};
const valid=()=>({...emptyRegistration(),legalName:'Empresa de prueba SAS',tradeName:'Cliente registro',ruc:'0991234567001',contactName:'Contacto de prueba',contactPhone:'0000000000',contactEmail:'registro@example.invalid',warehouseName:'Bodega de prueba',pickupAddress:'Calle de prueba',pickupMap:'https://example.invalid/mapa',pointRange:'11–20',channels:['Supermercados','Tiendas minoristas'],mainDestinations:'Destinos de prueba',productType:'Productos de prueba',consent:true});
let registrationId=0;
const key=crypto.randomUUID();
test('public registration creates a pending ficha, never a user, guide, or Sheets task',async()=>{
 backgroundTasks=0;
 const r=await call('/api/registro','POST',{data:valid(),requestId:key},'');assert.equal(r.status,201,JSON.stringify(await r.clone().json()));
 const receipt=await r.json();assert.ok(/^REG-\d+$/.test(receipt.reference));assert.ok(!JSON.stringify(receipt).includes('example.invalid'));
 const row=sqlite.prepare('SELECT * FROM client_registrations').get();registrationId=row.id;assert.equal(row.status,'pending');
 const normalized=JSON.parse(row.data);assert.equal(normalized.billingEmail,normalized.contactEmail);assert.equal(normalized.pickupContact,normalized.contactName);assert.equal(normalized.channels.length,2);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_accounts WHERE username_key != \'legacyclient\'').get().n,0);assert.equal(sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,0);assert.equal(backgroundTasks,0);
});
test('registration retries are idempotent and pending RUC duplicates are rejected',async()=>{
 const replay=await call('/api/registro','POST',{data:valid(),requestId:key},'');assert.equal(replay.status,200);assert.equal((await replay.json()).reused,true);
 assert.equal((await call('/api/registro','POST',{data:{...valid(),productType:'Distinto'},requestId:key},'')).status,409);
 assert.equal((await call('/api/registro','POST',{data:valid(),requestId:crypto.randomUUID()},'')).status,409);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_registrations').get().n,1);
});
test('invalid registrations and honeypot submissions are rejected without storing partial data',async()=>{
 for(const patch of [{ruc:'0000000000000'},{contactEmail:'bad'},{pickupFrom:'18:00',pickupTo:'08:00'},{consent:false},{channels:[]},{pickupMap:'javascript:alert(1)'},{billingSame:false,billingEmail:''}])assert.equal((await call('/api/registro','POST',{data:{...valid(),...patch},requestId:crypto.randomUUID()},'')).status,400);
 assert.equal((await call('/api/registro','POST',{data:valid(),requestId:crypto.randomUUID(),website:'bot'},'')).status,400);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_registrations').get().n,1);
});
test('registration details and approval are restricted to administration',async()=>{
 for(const cookie of ['', 'origen_driver=test-driver'])for(const method of ['GET','PATCH'])assert.equal((await call('/api/admin/registros',method,method==='PATCH'?{id:registrationId,action:'reject'}:undefined,cookie)).status,401);
 const r=await call('/api/admin/registros');assert.equal(r.status,200);assert.equal((await r.json()).registros[0].data.ruc,valid().ruc);
});
test('approval validates credentials, creates one account and reviews the ficha atomically',async()=>{
 backgroundTasks=0;
 assert.equal((await call('/api/admin/registros','PATCH',{id:registrationId,action:'approve',username:'registro.nuevo',password:'123'})).status,400);
 assert.equal(sqlite.prepare('SELECT status FROM client_registrations WHERE id=?').get(registrationId).status,'pending');
 const r=await call('/api/admin/registros','PATCH',{id:registrationId,action:'approve',username:'registro.nuevo',password:'RegistroSeguro-123',color:'#a48bde',note:'Nota interna'});assert.equal(r.status,200,JSON.stringify(await r.clone().json()));
 const row=sqlite.prepare('SELECT * FROM client_registrations WHERE id=?').get(registrationId);assert.equal(row.status,'approved');assert.equal(row.review_note,'Nota interna');
 const account=sqlite.prepare('SELECT * FROM client_accounts WHERE registration_id=?').get(registrationId);assert.equal(account.company,valid().tradeName);assert.notEqual(account.password_hash,'RegistroSeguro-123');
 const login=await call('/api/clientes/session','POST',{username:'registro.nuevo',password:'RegistroSeguro-123'},'');assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];assert.equal((await call('/api/admin/registros','GET',undefined,cookie)).status,401);
 assert.equal((await call('/api/admin/registros','PATCH',{id:registrationId,action:'approve',username:'registro.duplicado',password:'RegistroSeguro-123'})).status,409);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_accounts WHERE username_key != \'legacyclient\'').get().n,1);assert.equal(sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,0);assert.equal(backgroundTasks,0);
});
test('rejection creates no account and cannot later be approved accidentally',async()=>{
 const data={...valid(),ruc:'0991234567002',tradeName:'Registro rechazado'};
 assert.equal((await call('/api/registro','POST',{data,requestId:crypto.randomUUID()},'')).status,201);
 const {id}=sqlite.prepare('SELECT id FROM client_registrations WHERE ruc=?').get(data.ruc);
 assert.equal((await call('/api/admin/registros','PATCH',{id,action:'reject',note:'Sin cobertura'})).status,200);
 assert.equal((await call('/api/admin/registros','PATCH',{id,action:'approve',username:'registro.rechazado',password:'RegistroSeguro-123'})).status,409);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_accounts WHERE username_key != \'legacyclient\'').get().n,1);
});
test('two competing approvals create exactly one access',async()=>{
 const data={...valid(),ruc:'0991234567003',tradeName:'Aprobación concurrente'};
 await call('/api/registro','POST',{data,requestId:crypto.randomUUID()},'');const {id}=sqlite.prepare('SELECT id FROM client_registrations WHERE ruc=?').get(data.ruc);
 const responses=await Promise.all(['registro.uno','registro.dos'].map(username=>call('/api/admin/registros','PATCH',{id,action:'approve',username,password:'RegistroSeguro-123'})));
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_accounts WHERE registration_id=?').get(id).n,1);
});
test('large or malformed requests are bounded and do not expose applicant data',async()=>{
 assert.equal((await call('/api/registro','POST',{data:'x'.repeat(33000),requestId:crypto.randomUUID()},'')).status,413);
 const r=await worker.fetch(new Request('http://localhost/api/registro',{method:'POST',body:'bad-json'}),env,ctx);assert.equal(r.status,400);
});
test('an unavailable username leaves the request pending without partial company or color changes',async()=>{
 const data={...valid(),ruc:'0991234567004',tradeName:'Empresa sin aprobación'};
 await call('/api/registro','POST',{data,requestId:crypto.randomUUID()},'');const {id}=sqlite.prepare('SELECT id FROM client_registrations WHERE ruc=?').get(data.ruc);
 const r=await call('/api/admin/registros','PATCH',{id,action:'approve',username:'LegacyClient',password:'RegistroSeguro-123',color:'#58bcb0'});assert.equal(r.status,409);
 assert.equal(sqlite.prepare('SELECT status FROM client_registrations WHERE id=?').get(id).status,'pending');
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM companies WHERE name=?').get(data.tradeName).n,0);
});
test('public submissions are rate limited without storing raw IP addresses',async()=>{
 for(let i=0;i<11;i++) {
  const data={...valid(),ruc:String(991234567100+i).padStart(13,'0'),tradeName:`Prueba limite ${i}`};
  const r=await worker.fetch(new Request('http://localhost/api/registro',{method:'POST',headers:{'content-type':'application/json','x-real-ip':'192.0.2.1'},body:JSON.stringify({data,requestId:crypto.randomUUID()})}),env,ctx);
  assert.equal(r.status,i<10?201:429);
 }
 const row=sqlite.prepare('SELECT origin_hash FROM client_registrations WHERE origin_hash IS NOT NULL LIMIT 1').get();assert.equal(row.origin_hash.length,64);assert.notEqual(row.origin_hash,'192.0.2.1');
});
test('the public registration endpoint never exposes submitted fichas through GET',async()=>{
 const r=await call('/api/registro','GET',undefined,'');assert.ok([404,405].includes(r.status));assert.ok(!(await r.text()).includes('registro@example.invalid'));
});
