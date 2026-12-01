import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { adminCookie, seedAdmin, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec("CREATE TABLE routing_state(id INTEGER PRIMARY KEY,revision TEXT NOT NULL,data TEXT NOT NULL)");
sqlite.exec("CREATE TABLE driver_access_settings(id INTEGER PRIMARY KEY,legacy_enabled INTEGER NOT NULL DEFAULT 1)");
sqlite.exec(`CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, creation_key TEXT, creation_fingerprint TEXT, guide_code TEXT, tracking_token TEXT,
 company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, boxes_delivered INTEGER,
 scheduled_at TEXT, notes TEXT, service_type TEXT, creation_source TEXT, status TEXT, delivered_at INTEGER,
 created_at INTEGER, updated_at INTEGER, sheet_sync_pending INTEGER DEFAULT 0, sheet_sync_attempts INTEGER DEFAULT 0,
 sheet_last_attempt_at INTEGER, sheet_sync_operations TEXT DEFAULT '[]', sheet_sync_observability TEXT DEFAULT '[]',
 sheet_sync_lock_token TEXT, sheet_sync_lock_until INTEGER);
 CREATE TABLE guide_deletion_audit(guide_code TEXT PRIMARY KEY);
 INSERT INTO guide_deletion_audit VALUES ('ORI-2026-000149');`);
for (const [id,status,boxes] of [[1,'Solicitada',4],[2,'Solicitada',0],[3,'Cancelada',4],[4,'Entregada',4]])
 sqlite.prepare(`INSERT INTO delivery_requests(id,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id,'Prueba','Destino','Calle',boxes,'2026-10-14T08:00','',status,1,1);
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 return {bind(...values){return prepared(sql,values)},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin',ORIGEN_DRIVER_SESSION_SECRET:'test-driver'};
const ctx={waitUntil(p){p.catch(()=>{})},passThroughOnException(){}};
function request(method,body,cookie='origen_driver=test-driver') {
 return worker.fetch(new Request('http://localhost/api/agenda?desde=2026-10-12&hasta=2026-10-18',{method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);
}
test('agenda exposes requested and closed guides to authenticated drivers',async()=>{
 const r=await request('GET'); assert.equal(r.status,200);
 assert.deepEqual((await r.json()).guias.map(g=>g.status),['Solicitada','Solicitada','Cancelada','Entregada']);
});
test('driver can confirm a requested guide and then retire it, without skipping confirmation',async()=>{
 assert.equal((await request('PATCH',{id:1,nextStatus:'Retirada'})).status,409);
 const r=await request('PATCH',{id:1,nextStatus:'Confirmada'});assert.equal(r.status,200);assert.equal((await r.json()).status,'Confirmada');
 assert.equal((await request('PATCH',{id:1,nextStatus:'Confirmada'})).status,409);
 assert.equal((await request('PATCH',{id:1,nextStatus:'Retirada'})).status,200);
});
test('pending boxes allow confirmation but prevent pickup; closed guides cannot be confirmed',async()=>{
 assert.equal((await request('PATCH',{id:2,nextStatus:'Confirmada'})).status,200);
 assert.equal((await request('PATCH',{id:2,nextStatus:'Retirada'})).status,409);
 for(const id of [3,4]) assert.equal((await request('PATCH',{id,nextStatus:'Confirmada'})).status,409);
});
test('anonymous users cannot confirm guides',async()=>assert.equal((await request('PATCH',{id:2,nextStatus:'Confirmada'},'')).status,401));
test('driver can report a refused delivery as No receptada only with a reason',async()=>{
 assert.equal((await request('PATCH',{id:1,nextStatus:'No receptada',reason:'  '})).status,400);
 assert.equal((await request('PATCH',{id:3,nextStatus:'No receptada',reason:'El cliente no recibe'})).status,409);
 const r=await request('PATCH',{id:1,nextStatus:'No receptada',reason:'El cliente no quiso recibir'});assert.equal(r.status,200);
 const result=await r.json();assert.equal(result.status,'No receptada');assert.match(result.notes,/Novedad del chofer: El cliente no quiso recibir/);
});
