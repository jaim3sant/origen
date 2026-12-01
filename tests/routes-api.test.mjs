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
let changeRoutingAfterRead=false,changeGuideAtRoutingSave=null;
const writes=[];
db.prepare("UPDATE delivery_requests SET status='Solicitada', delivery_address='Samborondón',updated_at=1 WHERE id=1").run();
db.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]){return {bind(...v){return prepared(sql,v)},async first(){if(!/^\s*select\b/i.test(sql))writes.push(sql);if(changeGuideAtRoutingSave&&/^INSERT INTO routing_state/.test(sql)){const change=changeGuideAtRoutingSave;changeGuideAtRoutingSave=null;change()}const row=db.prepare(sql).get(...args)??null;if(changeRoutingAfterRead&&/SELECT revision,data FROM routing_state/.test(sql)){changeRoutingAfterRead=false;db.prepare("UPDATE routing_state SET revision='concurrent-dispatch' WHERE id=1").run()}return row},async run(){writes.push(sql);const r=db.prepare(sql).run(...args);return{success:true,meta:{changes:Number(r.changes)}}},async all(){return{results:db.prepare(sql).all(...args)}},async raw(){const s=db.prepare(sql);s.setReturnArrays(true);return s.all(...args)}}}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin-drivers',ORIGEN_DRIVER_PIN:'542169',ORIGEN_DRIVER_SESSION_SECRET:'test-shared-driver-session',ORIGEN_CLIENT_AUTH_SECRET:'test-client-drivers'};
const admin=adminCookie('test-admin-drivers');
async function request(url,method='GET',body,cookie=admin){
 const management=url.startsWith('/api/admin/rutas')||url.startsWith('/api/choferes/rutas')||url.startsWith('/api/admin/choferes')||url.startsWith('/api/choferes/session');
 const before=writes.length,pending=[];
 const ctx={waitUntil(p){if(management)throw new Error('Account management must not run Sheets recovery');pending.push(p.catch(()=>{}))},passThroughOnException(){}};
 const r=await worker.fetch(new Request('http://localhost'+url,{method,headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);
 await Promise.all(pending);
 if(management)assert.ok(writes.slice(before).every(sql=>/driver_accounts|driver_access_settings|routing_state|login_attempts/.test(sql)),'account actions must never mutate guides, photos, clients, or Sheets queues');
 return r;
}

let driver,token,revision,proposal;
const range='?desde=2030-12-30&hasta=2030-12-30';
async function read(){const r=await request('/api/admin/rutas'+range);assert.equal(r.status,200,await r.clone().text());return r.json()}
async function write(body){return request('/api/admin/rutas','POST',{revision,desde:'2030-12-30',hasta:'2030-12-30',selected:[driver.id],...body})}
test('dispatch is admin only, connected to individual active accounts and Site-only storage',async()=>{
 for(const cookie of ['', 'origen_driver=test-shared-driver-session'])assert.equal((await request('/api/admin/rutas'+range,'GET',undefined,cookie)).status,401);
 driver=(await (await request('/api/admin/choferes','POST',{name:'Benicio Prueba',username:'benicio.prueba',password:'Clave-Prueba-2030'})).json()).chofer;
 const auth=await request('/api/choferes/session','POST',{username:driver.username,password:'Clave-Prueba-2030'},'');token=auth.headers.get('set-cookie').split(';')[0];
 const data=await read();revision=data.revision;assert.equal(data.drivers[0].id,driver.id);assert.ok(!JSON.stringify(data.drivers).includes('password'));
});
test('proposals do not mutate guides or assignments, confirmation persists atomically and is idempotent on stale revision',async()=>{
 const original=db.prepare('SELECT * FROM delivery_requests').all();
 const p=await write({action:'propose'});assert.equal(p.status,200,await p.clone().text());proposal=await p.json();assert.equal(proposal.routes.length,1);assert.equal((await read()).data.routes.length,0);
 const confirmed=await write({action:'confirm',routes:proposal.routes});assert.equal(confirmed.status,200,await confirmed.clone().text());assert.equal((await write({action:'confirm',routes:proposal.routes})).status,409);
 assert.deepEqual(db.prepare('SELECT * FROM delivery_requests').all(),original);revision=(await read()).revision;
 const mine=await request('/api/choferes/rutas'+range,'GET',undefined,token);assert.equal((await mine.json()).routes.length,1);
 const legacy=await request('/api/choferes/rutas'+range,'GET',undefined,'origen_driver=test-shared-driver-session');assert.equal((await legacy.json()).routes.length,0);
});
test('another driver cannot advance an assigned guide, while all guides remain visible',async()=>{
 const other=(await (await request('/api/admin/choferes','POST',{name:'Otro Chofer',username:'otro.chofer',password:'Clave-Prueba-2030'})).json()).chofer;
 const login=await request('/api/choferes/session','POST',{username:other.username,password:'Clave-Prueba-2030'},'');const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await request('/api/agenda'+range,'GET',undefined,cookie)).status,200);
 const mine=await request('/api/choferes/rutas'+range,'GET',undefined,cookie);assert.equal((await mine.json()).routes.length,0);
 assert.equal((await request('/api/agenda','PATCH',{id:1,nextStatus:'Confirmada'},cookie)).status,403);
});
test('routes may be released before departure, and stale guide or inactive driver proposals are rejected',async()=>{
 const route=(await read()).data.routes[0];assert.equal((await write({action:'release',id:route.id})).status,200);revision=(await read()).revision;
 proposal=await (await write({action:'propose'})).json();db.prepare('UPDATE delivery_requests SET updated_at=2 WHERE id=1').run();
 assert.equal((await write({action:'confirm',routes:proposal.routes})).status,409);assert.equal((await read()).data.routes.length,0);
 proposal=await (await write({action:'propose'})).json();db.prepare("UPDATE driver_accounts SET status='inactive' WHERE id=?").run(driver.id);assert.equal((await write({action:'confirm',routes:proposal.routes})).status,400);
 db.prepare("UPDATE driver_accounts SET status='active' WHERE id=?").run(driver.id);
});
test('saved availability prevents allocation and invalid vehicle limits are rejected',async()=>{
 assert.equal((await write({action:'profile',profile:{id:driver.id,vehicle:'ABC123',maxBoxes:-1,maxStops:10,zones:[],days:[1]}})).status,400);
 assert.equal((await write({action:'profile',profile:{id:driver.id,vehicle:'ABC123',maxBoxes:100,maxStops:10,zones:[],days:[]}})).status,200);revision=(await read()).revision;
 const p=await (await write({action:'propose'})).json();assert.equal(p.routes.length,0);assert.equal(p.exceptions.length,1);
});
test('reassignment cannot exceed capacity or release an already started route',async()=>{
 await write({action:'profile',profile:{id:driver.id,vehicle:'ABC123',maxBoxes:100,maxStops:10,zones:[],days:[1]}});revision=(await read()).revision;
 proposal=await (await write({action:'propose'})).json();assert.equal(proposal.routes.length,1);
 assert.equal((await write({action:'confirm',routes:proposal.routes})).status,200);const data=await read();revision=data.revision;
 db.prepare("UPDATE delivery_requests SET status='En ruta',updated_at=3 WHERE id=1").run();
 assert.equal((await write({action:'release',id:data.data.routes[0].id})).status,409);assert.equal((await read()).data.routes.length,1);
});

test('a concurrent dispatch change cannot race a driver state update',async()=>{
 db.prepare("UPDATE delivery_requests SET status='Solicitada',updated_at=4 WHERE id=1").run();
 changeRoutingAfterRead=true;
 const r=await request('/api/agenda','PATCH',{id:1,nextStatus:'Confirmada'},token);assert.equal(r.status,409,await r.clone().text());
 assert.equal(db.prepare('SELECT status FROM delivery_requests WHERE id=1').get().status,'Solicitada');
});
function resetDispatch(){
 db.exec('DELETE FROM routing_state; DELETE FROM delivery_requests WHERE id>1');
 db.prepare("UPDATE delivery_requests SET status='Solicitada',boxes=2,scheduled_at='2030-12-30T10:00',updated_at=1 WHERE id=1").run();
}
function insertGuide(id,scheduledAt='2030-12-30T10:00',boxes=2){db.prepare("INSERT INTO delivery_requests(id,guide_code,tracking_token,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,created_at,updated_at) VALUES (?,?,?,'Empresa A','Destino','Samborondón',?,?,'','Solicitada',1,1)").run(id,'ORI-2030-'+String(id).padStart(6,'0'),'test-route-tracking-'+id,boxes,scheduledAt);}
async function assignFirst(){revision=(await read()).revision;const p=await (await write({action:'propose'})).json();assert.equal((await write({action:'confirm',routes:p.routes})).status,200);revision=(await read()).revision;}
test('cancelled assignments free slots in both proposal and confirmation without altering guide data',async()=>{
 resetDispatch();revision=(await read()).revision;
 await write({action:'profile',profile:{id:driver.id,vehicle:'TEST-001',maxBoxes:2,maxStops:1,zones:[],days:[1]}});await assignFirst();
 db.prepare("UPDATE delivery_requests SET status='Cancelada',updated_at=2 WHERE id=1").run();insertGuide(2);
 const p=await (await write({action:'propose'})).json();assert.equal(p.exceptions.length,0);assert.equal(p.routes[0].stops[0].id,2);
 const original=db.prepare('SELECT * FROM delivery_requests ORDER BY id').all();assert.equal((await write({action:'confirm',routes:p.routes})).status,200);assert.deepEqual(db.prepare('SELECT * FROM delivery_requests ORDER BY id').all(),original);
});
test('an assignment moved to a different day reserves the new day even though its route retains the original date',async()=>{
 resetDispatch();await assignFirst();db.prepare("UPDATE delivery_requests SET scheduled_at='2030-12-31T10:00',updated_at=2 WHERE id=1").run();insertGuide(2,'2030-12-31T10:00');
 const p=await (await write({action:'propose',desde:'2030-12-31',hasta:'2030-12-31'})).json();assert.equal(p.routes.length,0);assert.equal(p.exceptions[0].guide.id,2);
});
test('changed assigned quantities are respected when enforcing an optional box limit',async()=>{
 resetDispatch();revision=(await read()).revision;await write({action:'profile',profile:{id:driver.id,vehicle:'TEST-001',maxBoxes:9,maxStops:10,zones:[],days:[1]}});await assignFirst();
 db.prepare('UPDATE delivery_requests SET boxes=8,updated_at=2 WHERE id=1').run();insertGuide(2,'2030-12-30T11:00');const p=await (await write({action:'propose'})).json();assert.equal(p.routes.length,0);assert.equal(p.exceptions.length,1);
});
test('group edits cannot bypass unknown quantities when a destination driver has a box limit',async()=>{
 resetDispatch();db.prepare('UPDATE delivery_requests SET boxes=0 WHERE id=1').run();revision=(await read()).revision;
 const other=db.prepare("SELECT id,session_revision FROM driver_accounts WHERE username='otro.chofer'").get();
 await write({action:'profile',profile:{id:other.id,vehicle:'TEST-002',maxBoxes:5,maxStops:10,zones:[],days:[1]}});revision=(await read()).revision;
 const p=await (await write({action:'propose',selected:[driver.id,other.id]})).json();assert.equal(p.routes.length,1);p.routes[0].driverId=other.id;p.routes[0].driverVersion=other.session_revision;
 assert.equal((await write({action:'confirm',selected:[driver.id,other.id],routes:p.routes})).status,409);
});

test('a concurrent edit of an existing assignment cannot bypass scheduling checks during confirmation',async()=>{
 resetDispatch();await assignFirst();insertGuide(2,'2030-12-30T11:00');
 const p=await (await write({action:'propose'})).json();assert.equal(p.routes.length,1);
 changeGuideAtRoutingSave=()=>db.prepare("UPDATE delivery_requests SET scheduled_at='2030-12-30T11:00',updated_at=2 WHERE id=1").run();
 assert.equal((await write({action:'confirm',routes:p.routes})).status,409);assert.equal((await read()).data.routes.length,1);
});
test('driver routes follow the current scheduled date and hour; cancelled guides leave the assigned view',async()=>{
 resetDispatch();await assignFirst();db.prepare("UPDATE delivery_requests SET scheduled_at='2030-12-31T11:00',updated_at=2 WHERE id=1").run();
 const old=await request('/api/choferes/rutas'+range,'GET',undefined,token);assert.equal((await old.json()).routes.length,0);
 const moved=await request('/api/choferes/rutas?desde=2030-12-31&hasta=2030-12-31','GET',undefined,token);const route=(await moved.json()).routes[0];assert.equal(route.date,'2030-12-31');assert.equal(route.stops[0].scheduledAt,'2030-12-31T11:00');assert.equal(route.stops[0].originalScheduledAt,'2030-12-30T10:00');
 const admin=await request('/api/admin/rutas?desde=2030-12-31&hasta=2030-12-31');assert.equal((await admin.json()).assignedGuides[0].scheduled_at,'2030-12-31T11:00');
 db.prepare("UPDATE delivery_requests SET status='Cancelada',updated_at=3 WHERE id=1").run();const cancelled=await request('/api/choferes/rutas?desde=2030-12-31&hasta=2030-12-31','GET',undefined,token);assert.equal((await cancelled.json()).routes.length,0);
});
test('clients cannot read dispatch data or confirm assignments',async()=>{
 globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;const client=await createClientToken('client','Empresa A');
 for(const url of ['/api/admin/rutas'+range,'/api/choferes/rutas'+range])assert.equal((await request(url,'GET',undefined,`origen_cliente=${client}`)).status,401);
 assert.equal((await request('/api/admin/rutas','POST',{action:'confirm'},`origen_cliente=${client}`)).status,401);
});
