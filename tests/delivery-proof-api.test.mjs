import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createClientToken } from '../lib/client-auth.ts';
import { adminCookie, seedAdmin, seedClient, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec("CREATE TABLE routing_state(id INTEGER PRIMARY KEY,revision TEXT NOT NULL,data TEXT NOT NULL)");
sqlite.exec("CREATE TABLE driver_access_settings(id INTEGER PRIMARY KEY,legacy_enabled INTEGER NOT NULL DEFAULT 1)");
sqlite.exec(`PRAGMA foreign_keys=ON; CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, creation_key TEXT, creation_fingerprint TEXT, guide_code TEXT, tracking_token TEXT,
 company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, boxes_delivered INTEGER,
 scheduled_at TEXT, notes TEXT, service_type TEXT, creation_source TEXT, status TEXT, delivered_at INTEGER,
 created_at INTEGER, updated_at INTEGER, sheet_sync_pending INTEGER DEFAULT 0, sheet_sync_attempts INTEGER DEFAULT 0,
 sheet_last_attempt_at INTEGER, sheet_sync_operations TEXT DEFAULT '[]', sheet_sync_observability TEXT DEFAULT '[]',
 sheet_sync_lock_token TEXT, sheet_sync_lock_until INTEGER);
 CREATE TABLE guide_deletion_audit(guide_code TEXT PRIMARY KEY);
 INSERT INTO guide_deletion_audit VALUES ('ORI-2026-000149');`);
for(const file of ['0013_dizzy_aqueduct.sql','0014_amusing_warpath.sql','0015_famous_living_mummy.sql','0017_nappy_gambit.sql','0025_delivery_proof_photos.sql'])
 sqlite.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
for(let id=1;id<=9;id++) sqlite.prepare(`INSERT INTO delivery_requests(id,guide_code,tracking_token,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,`ORI-2030-${id}`,`tracking-secret-${id}-abcdefghijklmnop`,'Empresa A','Destino','Calle',2,'2030-01-02T10:00','',id===7?'Entregada':'En ruta',1,1);
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 return {bind(...v){return prepared(sql,v)},async run(){const result=sqlite.prepare(sql).run(...args);return {success:true,meta:{changes:Number(result.changes)}}},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
let failStorage=false, race=false, failBatch=false;
const objects=new Map();
const bucket={async put(key,value,options){if(failStorage)throw new Error('storage unavailable');objects.set(key,{bytes:new Uint8Array(value),options});if(race)sqlite.prepare("UPDATE delivery_requests SET status='Cancelada',updated_at=2 WHERE id=4").run();},async get(key){const o=objects.get(key);return o?{body:new Response(o.bytes).body}:null},async delete(key){objects.delete(key)}};
const env={DB:{prepare:prepared,async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(let i=0;i<statements.length;i++){if(failBatch&&i===1)throw new Error('test transaction rollback');results.push(await statements[i].run())}sqlite.exec('COMMIT');return results}catch(e){sqlite.exec('ROLLBACK');throw e}}},BUCKET:bucket,ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'proof-admin',ORIGEN_DRIVER_SESSION_SECRET:'proof-driver',ORIGEN_CLIENT_AUTH_SECRET:'proof-client'};
const ctx={waitUntil(p){p.catch(()=>{})},passThroughOnException(){}};
globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;
seedClient(sqlite,'own','Empresa A');
seedClient(sqlite,'other','Empresa B');
const own=await createClientToken('own','Empresa A'),other=await createClientToken('other','Empresa B');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKXcAAAAASUVORK5CYII=','base64');
const file=()=>new File([png],'producto.png',{type:'image/png'});
const current=id=>sqlite.prepare('SELECT status,sheet_sync_operations FROM delivery_requests WHERE id=?').get(id);
async function complete(id,photo=file(),cookie='origen_driver=proof-driver'){
 const form=new FormData();form.set('id',String(id));form.set('nextStatus','Entregada');for(const p of Array.isArray(photo)?photo:photo?[photo]:[])form.append('photo',p);
 return worker.fetch(new Request('http://localhost/api/agenda',{method:'PATCH',headers:{cookie},body:form}),env,ctx);
}
const view=(id,cookie='',extra='')=>worker.fetch(new Request(`http://localhost/api/comprobante?guia=ORI-2030-${id}${extra}`,{headers:{cookie}}),env,ctx);
test('drivers cannot close a delivery through JSON or multipart without a photograph',async()=>{
 const json=await worker.fetch(new Request('http://localhost/api/agenda',{method:'PATCH',headers:{cookie:'origen_driver=proof-driver','content-type':'application/json'},body:JSON.stringify({id:1,nextStatus:'Entregada'})}),env,ctx);
 assert.equal(json.status,400);assert.equal((await complete(1,null)).status,400);assert.equal(current(1).status,'En ruta');
});
test('anonymous users, clients and admin-only sessions cannot upload driver proof',async()=>{
 for(const cookie of ['',`origen_cliente=${own}`,adminCookie('proof-admin')])assert.equal((await complete(1,file(),cookie)).status,401);
});
test('invalid, disguised and oversized files are rejected before changing status',async()=>{
 for(const bad of [new File(['<svg/>'],'x.svg',{type:'image/svg+xml'}),new File(['<html>bad</html>'],'x.jpg',{type:'image/jpeg'}),new File([],'empty.jpg',{type:'image/jpeg'})])assert.equal((await complete(1,bad)).status,400);
 assert.equal((await complete(1,new File([new Uint8Array(4*1024*1024+1)],'large.png',{type:'image/png'}))).status,413);
 assert.equal(current(1).status,'En ruta');assert.equal(objects.size,0);
});
test('storage failure leaves the guide and its queue unchanged',async()=>{
 failStorage=true;try{assert.equal((await complete(2)).status,503)}finally{failStorage=false}
 assert.equal(current(2).status,'En ruta');assert.equal(current(2).sheet_sync_operations,'[]');
});
test('photo, delivered status and Sheets outbox commit together, while photos never enter Sheets payloads',async()=>{
 const r=await complete(1);assert.equal(r.status,200,await r.clone().text());
 const result=await r.json();assert.equal(result.status,'Entregada');assert.equal(result.sheetSync,'queued');
 const row=current(1),ops=JSON.parse(row.sheet_sync_operations);assert.equal(row.status,'Entregada');assert.equal(ops.length,1);
 assert.deepEqual(Object.keys(ops[0].changes).sort(),['estado','fechaEntregaReal','fechaProgramada']);
 assert.ok(!/photo|foto|comprobante|delivery-proofs|object_key/.test(row.sheet_sync_operations));
 const proof=sqlite.prepare('SELECT * FROM delivery_proofs WHERE guide_id=1').get();assert.equal(proof.size_bytes,png.length);assert.ok(objects.has(proof.object_key));
 assert.equal((await complete(1)).status,409);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM delivery_proofs WHERE guide_id=1').get().n,1);
});
test('concurrent guide change cannot be overwritten or gain a proof attachment',async()=>{
 race=true;try{assert.equal((await complete(4)).status,409)}finally{race=false}
 assert.equal(current(4).status,'Cancelada');assert.equal(sqlite.prepare('SELECT * FROM delivery_proofs WHERE guide_id=4').get(),undefined);
});
test('database transaction failure cannot mark delivered without a proof',async()=>{
 failBatch=true;try{assert.equal((await complete(5)).status,500)}finally{failBatch=false}
 assert.equal(current(5).status,'En ruta');assert.equal(current(5).sheet_sync_operations,'[]');assert.equal(sqlite.prepare('SELECT * FROM delivery_proofs WHERE guide_id=5').get(),undefined);
});
test('proof is private to the correct client, operational roles, or the exact guide tracking link',async()=>{
 for(const cookie of [`origen_cliente=${own}`,'origen_driver=proof-driver',adminCookie('proof-admin')]){
  const r=await view(1,cookie);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.equal(r.headers.get('cache-control'),'private, no-store');assert.deepEqual(Buffer.from(await r.arrayBuffer()),png);
 }
 assert.equal((await view(1)).status,404);assert.equal((await view(1,`origen_cliente=${other}`)).status,404);
 assert.equal((await view(1,'','&token=tracking-secret-1-abcdefghijklmnop')).status,200);
 assert.equal((await view(1,'','&token=tracking-secret-2-abcdefghijklmnop')).status,404);
 assert.deepEqual(await (await view(1,`origen_cliente=${own}`,'&info=1')).json(),{available:true,uploadedAt:sqlite.prepare('SELECT uploaded_at FROM delivery_proofs WHERE guide_id=1').get().uploaded_at,count:1});
});
test('old delivered guides remain readable without requiring a retroactive photo',async()=>{
 const r=await view(7,`origen_cliente=${own}`,'&info=1');assert.equal(r.status,200);assert.deepEqual(await r.json(),{available:false,uploadedAt:null,count:0});assert.equal(current(7).status,'Entregada');
});
const jpeg=Buffer.from([255,216,255,224,0,16,74,70,73,70,0,1,255,217]);
test('a delivery can carry several photographs, each served in order to authorised viewers',async()=>{
 const photos=[file(),new File([jpeg],'b.jpg',{type:'image/jpeg'}),file()];
 const r=await complete(8,photos);assert.equal(r.status,200,await r.clone().text());assert.equal(current(8).status,'Entregada');
 const rows=sqlite.prepare('SELECT * FROM delivery_proofs WHERE guide_id=8 ORDER BY id').all();assert.equal(rows.length,3);
 assert.deepEqual(rows.map(row=>row.mime_type),['image/png','image/jpeg','image/png']);for(const row of rows)assert.ok(objects.has(row.object_key));
 assert.deepEqual(await (await view(8,`origen_cliente=${own}`,'&info=1')).json(),{available:true,uploadedAt:rows[0].uploaded_at,count:3});
 const second=await view(8,'','&token=tracking-secret-8-abcdefghijklmnop&foto=2');assert.equal(second.status,200);assert.equal(second.headers.get('content-type'),'image/jpeg');assert.deepEqual(Buffer.from(await second.arrayBuffer()),jpeg);
 assert.equal((await view(8,`origen_cliente=${own}`)).headers.get('content-type'),'image/png');
 for(const bad of ['4','0','-1','x','1.5'])assert.equal((await view(8,`origen_cliente=${own}`,`&foto=${bad}`)).status,404);
 assert.equal((await view(8,`origen_cliente=${other}`,'&foto=2')).status,404);
});
test('too many photographs or one invalid photograph leave the guide open and store nothing',async()=>{
 const before=objects.size;
 assert.equal((await complete(9,Array.from({length:7},file))).status,400);
 assert.equal((await complete(9,[file(),new File(['<html>bad</html>'],'x.jpg',{type:'image/jpeg'})])).status,400);
 assert.equal(current(9).status,'En ruta');assert.equal(objects.size,before);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM delivery_proofs WHERE guide_id=9').get().n,0);
});
test('a failed upload in the middle removes the photographs already stored',async()=>{
 const before=objects.size;let puts=0;const put=bucket.put;
 bucket.put=async(...args)=>{if(++puts===2)throw new Error('storage unavailable');return put(...args)};
 try{assert.equal((await complete(9,[file(),file(),file()])).status,503)}finally{bucket.put=put}
 assert.equal(current(9).status,'En ruta');assert.equal(objects.size,before);
});
test('delivering again after a status correction replaces the previous photographs',async()=>{
 assert.equal((await complete(9,[file(),file()])).status,200);
 const old=sqlite.prepare('SELECT object_key FROM delivery_proofs WHERE guide_id=9').all().map(row=>row.object_key);assert.equal(old.length,2);
 sqlite.prepare("UPDATE delivery_requests SET status='En ruta',updated_at=3 WHERE id=9").run();
 assert.equal((await complete(9,file())).status,200);
 const now=sqlite.prepare('SELECT object_key FROM delivery_proofs WHERE guide_id=9').all().map(row=>row.object_key);assert.equal(now.length,1);
 assert.ok(!old.includes(now[0]));for(const key of old)assert.ok(!objects.has(key));assert.ok(objects.has(now[0]));
});
