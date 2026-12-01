import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { adminCookie, seedAdmin, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default:worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec("CREATE TABLE driver_access_settings(id INTEGER PRIMARY KEY,legacy_enabled INTEGER NOT NULL DEFAULT 1)");
sqlite.exec(`CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, creation_key TEXT, creation_fingerprint TEXT, guide_code TEXT, tracking_token TEXT,
 company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, boxes_delivered INTEGER,
 scheduled_at TEXT, notes TEXT, service_type TEXT, creation_source TEXT, status TEXT, delivered_at INTEGER,
 created_at INTEGER, updated_at INTEGER, sheet_sync_pending INTEGER DEFAULT 0, sheet_sync_attempts INTEGER DEFAULT 0,
 sheet_last_attempt_at INTEGER, sheet_sync_operations TEXT DEFAULT '[]', sheet_sync_observability TEXT DEFAULT '[]',
 sheet_sync_lock_token TEXT, sheet_sync_lock_until INTEGER);`);
const insert=sqlite.prepare(`INSERT INTO delivery_requests(id,guide_code,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
for(let id=1;id<=1122;id++) insert.run(id,`ORI-2026-${String(id).padStart(6,'0')}`,id%2?'Empresa A':'Empresa B','Destino','Calle',2,id<=600?'2019-01-01T08:00':id<=1120?'2020-10-21T08:00':id===1121?'2020-10-25T20:00':'2020-10-26T06:00','',id<=600?'Entregada':id===601?'Asignada':'Confirmada',1,1);
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 assert.match(sql,/^\s*select\b/i,'Listing must never mutate production data');
 return {bind(...values){return prepared(sql,values)},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'pagination-admin',ORIGEN_DRIVER_SESSION_SECRET:'pagination-driver'};
const ctx={waitUntil(){throw new Error('Read filters must not schedule Sheets writes')},passThroughOnException(){}};
const req=(path,cookie=adminCookie('pagination-admin'))=>worker.fetch(new Request(`http://localhost${path}`,{headers:{cookie}}),env,ctx);
test('all 1122 guides are reachable in stable pages of 50, without duplicated or missing rows',async()=>{
 const ids=[];
 for(let page=1;page<=23;page++){
  const r=await req(`/api/guias?page=${page}`);assert.equal(r.status,200);const d=await r.json();assert.equal(d.pagination.total,1122);assert.equal(d.pagination.totalPages,23);assert.ok(d.guias.length<=50);ids.push(...d.guias.map(g=>g.id));
 }
 assert.equal(new Set(ids).size,1122);assert.equal(ids.length,1122);assert.deepEqual(ids,Array.from({length:1122},(_,i)=>1122-i));
});
test('filters and counters use the complete result before pagination, including legacy statuses',async()=>{
 let d=await (await req('/api/guias?status=Confirmada&company=Empresa+A&desde=2020-10-19&hasta=2020-10-25')).json();
 assert.equal(d.pagination.total,261);assert.equal(d.summary.counts.Confirmada,261);assert.equal(d.summary.activeBoxes,522);assert.equal(d.guias.length,50);
 d=await (await req('/api/guias?search=000601&status=Confirmada')).json();assert.deepEqual(d.guias.map(g=>g.id),[601]);assert.equal(d.guias[0].status,'Confirmada');
 d=await (await req('/api/guias?search=%25')).json();assert.equal(d.pagination.total,0);
 d=await (await req('/api/guias?page=99999999&search=000601')).json();assert.equal(d.pagination.page,1);assert.equal(d.guias[0].id,601);
});
test('agenda returns all 521 guides of the requested week beyond both old limits, with inclusive final day',async()=>{
 const r=await req('/api/agenda?desde=2020-10-19&hasta=2020-10-25','origen_driver=pagination-driver');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');const d=await r.json();assert.equal(d.guias.length,521);assert.ok(d.guias.some(g=>g.id===1121));assert.ok(!d.guias.some(g=>g.id===1122||g.id<=600));
 const day=await (await req('/api/agenda?desde=2020-10-26&hasta=2020-10-26')).json();assert.deepEqual(day.guias.map(g=>g.id),[1122]);
});
test('alerts include all 522 open guides outside the visible page and week',async()=>{
 const r=await req('/api/guias/alerts?scope=admin');assert.equal(r.status,200);const d=await r.json();assert.equal(d.alerts.length,522);assert.ok(d.alerts.some(g=>g.id===601));assert.ok(d.alerts.some(g=>g.id===1122));
});
test('authentication and invalid query ranges are enforced',async()=>{
 for(const url of ['/api/guias?page=0','/api/guias?desde=2026-02-30','/api/guias?desde=2026-10-22&hasta=2026-10-01','/api/guias?status=inventado','/api/agenda?desde=2026-01-01&hasta=2026-03-01','/api/agenda?desde=oops']) assert.equal((await req(url)).status,400,url);
 assert.equal((await req('/api/guias','origen_driver=pagination-driver')).status,401);
 for(const url of ['/api/guias','/api/agenda']) assert.equal((await req(url,'')).status,401);
});
