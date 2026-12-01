import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createClientToken } from '../lib/client-auth.ts';
import { seedClient, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, guide_code TEXT, tracking_token TEXT, company TEXT,
 delivery_point TEXT, delivery_address TEXT, boxes INTEGER, scheduled_at TEXT,
 delivered_at INTEGER, notes TEXT, status TEXT, created_at INTEGER);`);
for (const file of ['0013_dizzy_aqueduct.sql','0014_amusing_warpath.sql','0015_famous_living_mummy.sql'])
 sqlite.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
const insert=sqlite.prepare('INSERT INTO delivery_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
for(let id=1;id<=1122;id++) insert.run(id,`ORI-2030-${id}`,null,'Empresa A','Destino','Calle',2,'2030-12-30T10:00',null,'',id%2?'Entregada':'Solicitada',1);
insert.run(2000,'OTRA',null,'Empresa B','Destino','Calle',999,'2030-12-30T10:00',null,'','Entregada',2);
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 assert.match(sql,/^\s*select\b/i,'Reading the client history must not write or synchronize Sheets');
 return {bind(...v){return prepared(sql,v)},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const s=sqlite.prepare(sql);s.setReturnArrays(true);return s.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_CLIENT_AUTH_SECRET:'pagination-test'};
globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;
seedClient(sqlite,'test-user','Empresa A');
seedClient(sqlite,'empty-user','Empresa C');
const token=await createClientToken('test-user','Empresa A');
const empty=await createClientToken('empty-user','Empresa C');
const ctx={waitUntil(){throw new Error('History reads must not enqueue background writes')},passThroughOnException(){}};
const call=(query='',cookie=`origen_cliente=${token}`)=>worker.fetch(new Request('http://localhost/api/clientes/guias'+query,{headers:{cookie}}),env,ctx);
test('all 1122 client guides remain reachable beyond 250, with full counters and tenant isolation',async()=>{
 const ids=[];
 for(let page=1;page<=23;page++){
  const r=await call('?page='+page);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');
  const d=await r.json();assert.deepEqual(d.summary,{total:1122,boxes:2244,delivered:561});
  assert.equal(d.pagination.totalPages,23);assert.equal(d.pagination.page,page);assert.ok(d.guias.length<=50);
  ids.push(...d.guias.map(g=>g.id));
 }
 assert.equal(new Set(ids).size,1122);assert.deepEqual(ids,Array.from({length:1122},(_,i)=>1122-i));
 const scoped=await (await call('?page=1&company=Empresa+B')).json();assert.equal(scoped.summary.total,1122);assert.ok(!scoped.guias.some(g=>g.id===2000));
});
test('empty histories, out-of-range pages, invalid pages and anonymous access are handled',async()=>{
 const d=await (await call('?page=99999999')).json();assert.equal(d.pagination.page,23);assert.equal(d.guias.length,22);
 const zero=await (await call('?page=99',`origen_cliente=${empty}`)).json();assert.deepEqual(zero.summary,{total:0,boxes:0,delivered:0});assert.equal(zero.pagination.page,1);assert.deepEqual(zero.guias,[]);
 for(const q of ['0','-1','1.5','abc','1000000000',''])assert.equal((await call('?page='+q)).status,400);
 assert.equal((await call('','')).status,401);
});
