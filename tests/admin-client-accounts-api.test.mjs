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
// Cuentas que antes venían de ORIGEN_CLIENT_CREDENTIALS (HMAC) y _V2/_V3 (PBKDF2), ya
// registradas en la base tal como las deja npm run db:import-clients -- --from-env.
const LEGACY_ACCOUNTS=3,legacySalt='ab'.repeat(16);
const insertLegacy=sqlite.prepare("INSERT INTO client_accounts (username,username_key,company,password_hash,password_salt,password_iterations,password_algorithm,password_identity,created_at) VALUES (?,?,?,?,?,?,?,?,1)");
insertLegacy.run('LegacyClient','legacyclient','Empresa anterior',createHmac('sha256','test-client').update('LegacyClient\0Anterior-123').digest('hex'),'',0,'hmac','LegacyClient');
for(const version of [2,3])insertLegacy.run(`AnteriorV${version}`,`anteriorv${version}`,`Empresa V${version}`,pbkdf2Sync('AnteriorSeguro-123',Buffer.from(legacySalt,'hex'),100000,32,'sha256').toString('hex'),legacySalt,100000,'pbkdf2',null);
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 return {bind(...values){return prepared(sql,values)},async run(){sqlite.prepare(sql).run(...args);return {success:true}},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared, async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(const stmt of statements)results.push(await stmt.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin',ORIGEN_DRIVER_SESSION_SECRET:'test-driver',ORIGEN_CLIENT_AUTH_SECRET:'test-client'};
let backgroundTasks = 0;
const ctx={waitUntil(p){backgroundTasks++;p.catch(()=>{})},passThroughOnException(){}};
const admin=adminCookie('test-admin');
function call(path,method='GET',body,cookie=admin){return worker.fetch(new Request(`http://localhost${path}`,{method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);}
const account={company:'Cliente nuevo',username:'cliente.nuevo',password:'NuevaClave-123'};
let clientCookie='';
test('only admins can list or create accounts',async()=>{
 for(const cookie of ['', 'origen_driver=test-driver'])for(const method of ['GET','POST'])assert.equal((await call('/api/admin/clientes',method,method==='POST'?account:undefined,cookie)).status,401);
});
test('creates company and protected credentials atomically without exposing passwords',async()=>{
 const r=await call('/api/admin/clientes','POST',account);assert.equal(r.status,201,JSON.stringify(await r.clone().json()));
 assert.deepEqual(await r.json(),{cliente:{company:account.company,username:account.username,status:'active',version:'1',color:'#4ba3c7',notificationEmail:''}});
 const row=sqlite.prepare('SELECT * FROM client_accounts WHERE username=?').get(account.username);assert.notEqual(row.password_hash,account.password);assert.equal(row.password_hash.length,64);assert.equal(row.password_salt.length,32);
 assert.equal(sqlite.prepare('SELECT name FROM companies WHERE name=?').get(account.company).name,account.company);
 const list=await call('/api/admin/clientes');const text=await list.text();assert.ok(text.includes(account.username));assert.ok(text.includes('LegacyClient'));assert.ok(!text.includes('password'));assert.ok(!text.includes(row.password_hash));
});
test('login does not list client accounts and accepts the username in any case',async()=>{
 assert.equal((await call('/api/clientes/empresas','GET',undefined,'')).status,404);
 assert.equal((await call('/api/clientes/session','POST',{username:account.username,password:'Incorrecta-123'},'')).status,401);
 const r=await call('/api/clientes/session','POST',{username:account.username.toUpperCase(),password:account.password},'');assert.equal(r.status,200);
 clientCookie=r.headers.get('set-cookie').split(';')[0];
 const session=await call('/api/clientes/session','GET',undefined,clientCookie);assert.equal((await session.json()).company,account.company);
 assert.equal((await call('/api/admin/clientes','POST',account,clientCookie)).status,401);
});
test('new client creates guides exclusively for its company and can access only its own guides',async()=>{
 const r=await call('/api/guias','POST',{company:'Otra empresa',pedidos:[{punto:'Destino test',direccion:'Direccion test',cajas:1,fechaHora:'2026-10-22T09:00'}]},clientCookie);assert.equal(r.status,201,JSON.stringify(await r.clone().json()));
 const row=sqlite.prepare('SELECT company FROM delivery_requests ORDER BY id DESC LIMIT 1').get();assert.equal(row.company,account.company);
 const own=await call('/api/clientes/guias','GET',undefined,clientCookie);assert.equal(own.status,200);const data=await own.json();assert.equal(data.guias.length,1);
 sqlite.prepare("INSERT INTO delivery_requests(company,delivery_point,delivery_address,boxes,scheduled_at,status,created_at,updated_at) VALUES ('Otra empresa','Oculto','Calle',1,'2026-10-22T09:00','Solicitada',1,1)").run();
 const scoped=await call('/api/clientes/guias','GET',undefined,clientCookie);assert.deepEqual((await scoped.json()).guias.map(g=>g.id),data.guias.map(g=>g.id));
});
test('duplicate usernames, including legacy accounts and case variants, are rejected',async()=>{
 const before=sqlite.prepare('SELECT count(*) AS n FROM companies').get().n;
 for(const username of [account.username.toUpperCase(),'legacyclient'])assert.equal((await call('/api/admin/clientes','POST',{...account,company:'Empresa no creada',username})).status,409);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM companies').get().n,before);
});
test('invalid usernames and short passwords are rejected without creating a client',async()=>{
 for(const patch of [{password:'123'},{username:'con espacios'},{company:''},{username:'xy'},{password:5}])assert.equal((await call('/api/admin/clientes','POST',{...account,...patch})).status,400);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM client_accounts').get().n,1+LEGACY_ACCOUNTS);
});
test('imported HMAC credentials keep working without a password reset',async()=>{
 const r=await call('/api/clientes/session','POST',{username:'legacyclient',password:'Anterior-123'},'');assert.equal(r.status,200);
});
test('existing company spelling is reused when an additional user is created',async()=>{
 const r=await call('/api/admin/clientes','POST',{...account,username:'otro.usuario',company:'CLIENTE NUEVO'});assert.equal(r.status,201);assert.equal((await r.json()).cliente.company,account.company);
});

test('imported PBKDF2 credentials (former V2 and V3) keep working',async()=>{
 for(const version of [2,3]) {
  const r=await call('/api/clientes/session','POST',{username:`AnteriorV${version}`,password:'AnteriorSeguro-123'},'');assert.equal(r.status,200);
 }
});
test('configured credential variables no longer grant access on their own',async()=>{
 env.ORIGEN_CLIENT_CREDENTIALS_V3=JSON.stringify([{username:'SoloVariable',company:'Empresa variable',passwordHash:pbkdf2Sync('SoloVariable-123',Buffer.from(legacySalt,'hex'),100000,32,'sha256').toString('hex'),passwordSalt:legacySalt,passwordIterations:100000}]);
 assert.equal((await call('/api/clientes/session','POST',{username:'SoloVariable',password:'SoloVariable-123'},'')).status,401);
 delete env.ORIGEN_CLIENT_CREDENTIALS_V3;
});

async function clientRow(username) {
 const r=await call('/api/admin/clientes');assert.equal(r.status,200);
 return (await r.json()).clientes.find(c=>c.username===username);
}
async function manage(username,patch={},method='PATCH') {
 const current=await clientRow(username);assert.ok(current);
 return call('/api/admin/clientes',method,{originalUsername:username,version:current.version,...patch});
}
async function login(username,password) {
 const r=await call('/api/clientes/session','POST',{username,password},'');
 assert.equal(r.status,200,JSON.stringify(await r.clone().json()));
 return r.headers.get('set-cookie').split(';')[0];
}
test('client management rejects client and driver sessions for edits and deletions',async()=>{
 for(const cookie of ['',clientCookie,'origen_driver=test-driver'])for(const method of ['PATCH','DELETE'])
  assert.equal((await call('/api/admin/clientes',method,{originalUsername:account.username,version:'1',status:'inactive'},cookie)).status,401);
});
test('inactive users lose both existing sessions and ability to log in',async()=>{
 const r=await manage(account.username,{status:'inactive'});assert.equal(r.status,200);
 assert.equal((await call('/api/clientes/session','GET',undefined,clientCookie)).status,401);
 assert.equal((await call('/api/clientes/session','POST',{username:account.username,password:account.password},'')).status,401);
 assert.equal((await call('/api/clientes/guias','GET',undefined,clientCookie)).status,401);
 assert.equal((await call('/api/guias','POST',{pedidos:[]},clientCookie)).status,401);
 assert.equal((await clientRow(account.username)).status,'inactive');
});
test('reactivation enables fresh sign-in without reviving old sessions',async()=>{
 assert.equal((await manage(account.username,{status:'active'})).status,200);
 assert.equal((await call('/api/clientes/session','GET',undefined,clientCookie)).status,401);
 clientCookie=await login(account.username,account.password);
 assert.equal((await call('/api/clientes/session','GET',undefined,clientCookie)).status,200);
});
test('editing username and password revokes sessions while preserving existing guides',async()=>{
 const before=sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n;
 const r=await manage(account.username,{username:'cliente.editado',password:'ClaveEditada-123'});assert.equal(r.status,200,JSON.stringify(await r.clone().json()));
 assert.equal((await call('/api/clientes/session','GET',undefined,clientCookie)).status,401);
 assert.equal((await call('/api/clientes/session','POST',{username:account.username,password:account.password},'')).status,401);
 assert.equal((await call('/api/clientes/session','POST',{username:'cliente.editado',password:account.password},'')).status,401);
 const fresh=await login('cliente.editado','ClaveEditada-123');
 assert.equal((await (await call('/api/clientes/session','GET',undefined,fresh)).json()).company,account.company);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,before);
 assert.equal(sqlite.prepare("SELECT count(*) AS n FROM delivery_requests WHERE company='Cliente nuevo'").get().n,1);
 assert.equal(await clientRow(account.username),undefined);
});
test('empty optional password preserves credentials and stale edits are rejected',async()=>{
 const old=await clientRow('cliente.editado');
 const r=await manage('cliente.editado',{password:''});assert.equal(r.status,200);
 assert.equal((await manage('cliente.editado',{password:'ClaveEditada-123'})).status,200);
 await login('cliente.editado','ClaveEditada-123');
 assert.equal((await call('/api/admin/clientes','PATCH',{originalUsername:old.username,version:old.version,status:'inactive'})).status,409);
 assert.equal((await manage('cliente.editado',{status:'unknown'})).status,400);
 assert.equal((await manage('cliente.editado',{username:'LegacyClient'})).status,409);
});
test('deleting access revokes sessions, hides the username, and retains company and guides',async()=>{
 const cookie=await login('otro.usuario',account.password),before=sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n;
 const r=await manage('otro.usuario',{},'DELETE');assert.equal(r.status,200);
 assert.equal((await call('/api/clientes/session','GET',undefined,cookie)).status,401);
 assert.equal((await call('/api/clientes/session','POST',{username:'otro.usuario',password:account.password},'')).status,401);
 assert.equal(await clientRow('otro.usuario'),undefined);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,before);
 assert.ok(sqlite.prepare('SELECT id FROM companies WHERE name=?').get(account.company));
});
test('legacy HMAC users can be renamed without changing passwords or allowing legacy fallback',async()=>{
 const old=await login('LegacyClient','Anterior-123');
 const r=await manage('LegacyClient',{username:'legacy.renamed',password:''});assert.equal(r.status,200,JSON.stringify(await r.clone().json()));
 assert.equal((await call('/api/clientes/session','POST',{username:'LegacyClient',password:'Anterior-123'},'')).status,401);
 assert.equal((await call('/api/clientes/session','GET',undefined,old)).status,401);
 await login('legacy.renamed','Anterior-123');
});
test('legacy PBKDF2 accounts support deactivation, activation and password resets',async()=>{
 for(const version of [2,3]) {
  const username=`AnteriorV${version}`,old=await login(username,'AnteriorSeguro-123');
  assert.equal((await manage(username,{status:'inactive'})).status,200);
  assert.equal((await call('/api/clientes/session','GET',undefined,old)).status,401);
  assert.equal((await call('/api/clientes/session','POST',{username,password:'AnteriorSeguro-123'},'')).status,401);
  assert.equal((await manage(username,{status:'active',password:'CambioSeguro-123'})).status,200);
  await login(username,'CambioSeguro-123');
  assert.equal((await call('/api/clientes/session','POST',{username,password:'AnteriorSeguro-123'},'')).status,401);
 }
});

test('account edits cannot change company names or historical guide data',async()=>{
 const before=JSON.stringify(sqlite.prepare('SELECT * FROM delivery_requests ORDER BY id').all());
 const companies=JSON.stringify(sqlite.prepare('SELECT * FROM companies ORDER BY id').all());
 assert.equal((await manage('cliente.editado',{company:'Nombre nuevo'})).status,400);
 assert.equal(JSON.stringify(sqlite.prepare('SELECT * FROM delivery_requests ORDER BY id').all()),before);
 assert.equal(JSON.stringify(sqlite.prepare('SELECT * FROM companies ORDER BY id').all()),companies);
});
test('all access administration endpoints skip Sheets recovery and preserve complete guide rows',async()=>{
 const before=JSON.stringify(sqlite.prepare('SELECT * FROM delivery_requests ORDER BY id').all());
 backgroundTasks=0;
 const cookie=await login('cliente.editado','ClaveEditada-123');
 await call('/api/clientes/session','GET',undefined,cookie);
 await call('/api/admin/clientes');await call('/api/empresas');
 assert.equal((await call('/api/admin/clientes','POST',{company:'Empresa aislada',username:'aislado.test',password:'ClaveAislada-123'})).status,201);
 assert.equal((await manage('aislado.test',{password:'OtraClaveAislada-123'})).status,200);
 assert.equal((await manage('aislado.test',{status:'inactive'})).status,200);
 assert.equal((await manage('aislado.test',{status:'active'})).status,200);
 assert.equal((await manage('aislado.test',{},'DELETE')).status,200);
 assert.equal(backgroundTasks,0,'Access changes must never schedule Sheets writes or retries');
 assert.equal(JSON.stringify(sqlite.prepare('SELECT * FROM delivery_requests ORDER BY id').all()),before);
});

test('company color is shared by users, persists in metadata, and changes no guides or Sheets work',async()=>{
 const before=JSON.stringify(sqlite.prepare('SELECT * FROM delivery_requests ORDER BY id').all());backgroundTasks=0;
 const base={company:'Empresa colores',username:'color.principal',password:'ColorSeguro-123',color:'#a48bde'};
 const created=await call('/api/admin/clientes','POST',base);assert.equal(created.status,201);assert.equal((await created.json()).cliente.color,base.color);
 const second=await call('/api/admin/clientes','POST',{company:base.company,username:'color.segundo',password:base.password});assert.equal(second.status,201);assert.equal((await second.json()).cliente.color,base.color);
 const cookie=await login(base.username,base.password),old=await clientRow(base.username);
 const updated=await manage(base.username,{color:'#58bcb0'});assert.equal(updated.status,200);
 assert.equal((await updated.json()).cliente.version,old.version,'color-only edits must not revoke sessions');
 assert.equal((await call('/api/clientes/session','GET',undefined,cookie)).status,200);
 assert.equal((await clientRow('color.segundo')).color,'#58bcb0');
 const metadata=await (await call('/api/empresas')).json();assert.equal(metadata.colores['empresa colores'],'#58bcb0');
 assert.equal((await manage(base.username,{color:'red; background:url(test)'})).status,400);
 assert.equal((await call('/api/admin/clientes','POST',{...base,username:'color.invalido',color:'#000000'})).status,400);
 assert.equal((await manage(base.username,{},'DELETE')).status,200);
 assert.equal((await (await call('/api/empresas')).json()).colores['empresa colores'],'#58bcb0','deleting a login preserves the company color');
 assert.equal(backgroundTasks,0);assert.equal(JSON.stringify(sqlite.prepare('SELECT * FROM delivery_requests ORDER BY id').all()),before);
});
test('the notification email is per company, validated, shared by its users and listed',async()=>{
 const base={company:'Empresa Avisos',username:'avisos.uno',password:'ClaveAvisos-123'};
 assert.equal((await call('/api/admin/clientes','POST',{...base,notificationEmail:'no-es-correo'})).status,400);
 assert.equal(sqlite.prepare("SELECT count(*) AS n FROM client_accounts WHERE username='avisos.uno'").get().n,0,'an invalid email creates nothing');
 let r=await call('/api/admin/clientes','POST',{...base,notificationEmail:' Logistica@Empresa.test; compras@empresa.test '});assert.equal(r.status,201);
 assert.equal((await r.json()).cliente.notificationEmail,'logistica@empresa.test, compras@empresa.test');
 assert.equal((await call('/api/admin/clientes','POST',{...base,username:'avisos.dos'})).status,201);
 let list=(await (await call('/api/admin/clientes')).json()).clientes.filter(c=>c.company==='Empresa Avisos');
 assert.deepEqual(list.map(c=>c.notificationEmail),['logistica@empresa.test, compras@empresa.test','logistica@empresa.test, compras@empresa.test']);
 const dos=list.find(c=>c.username==='avisos.dos');
 r=await manage('avisos.dos',{notificationEmail:'',version:dos.version});assert.equal(r.status,200);
 assert.equal((await r.json()).cliente.notificationEmail,'');
 assert.equal(sqlite.prepare("SELECT notification_email FROM companies WHERE name='Empresa Avisos'").get().notification_email,'');
});
