import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createClientToken } from '../lib/client-auth.ts';
import { googleMapsUrl, wazeUrl } from '../lib/delivery-location.ts';
import { adminCookie, seedAdmin, seedClient, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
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
sqlite.exec(DELIVERY_LOCATION_SQL);
function prepared(sql,args=[]) {
 return {bind(...values){return prepared(sql,values)},async run(){const r=sqlite.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes)}}},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin',ORIGEN_DRIVER_SESSION_SECRET:'test-driver',ORIGEN_CLIENT_AUTH_SECRET:'test-client'};
const ctx={waitUntil(p){p.catch(()=>{})},passThroughOnException(){}};
globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;
seedClient(sqlite,'test-pink','The Pink Stuff');
const token=await createClientToken('test-pink','The Pink Stuff');
const supermaxi={placeId:'ChIJ_test-Supermaxi_123',lat:-2.1700123456789,lng:-79.9224};
function call(path,method,body,cookie){return worker.fetch(new Request(`http://localhost${path}`,{method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);}
const pedido=(extra={})=>({punto:'Supermaxi Vía a la Costa',direccion:'Av. del Bombero km 6.5, Guayaquil',cajas:3,fechaHora:'2026-11-20T10:00',...extra});
const latest=()=>sqlite.prepare('SELECT id,delivery_address,delivery_place_id,delivery_lat,delivery_lng,updated_at FROM delivery_requests ORDER BY id DESC LIMIT 1').get();
let guideId;
test('a guide created with a place chosen on the map stores its exact coordinates and returns them to the client',async()=>{
 const r=await call('/api/guias','POST',{requestId:crypto.randomUUID(),pedidos:[pedido({ubicacion:supermaxi})]},`origen_cliente=${token}`);
 assert.equal(r.status,201,await r.clone().text());
 const row=latest();guideId=row.id;
 assert.equal(row.delivery_place_id,supermaxi.placeId);assert.equal(row.delivery_lat,-2.1700123);assert.equal(row.delivery_lng,-79.9224);
 const list=await (await call('/api/clientes/guias','GET',undefined,`origen_cliente=${token}`)).json();
 assert.deepEqual([list.guias[0].deliveryPlaceId,list.guias[0].deliveryLat,list.guias[0].deliveryLng],[supermaxi.placeId,-2.1700123,-79.9224]);
});
test('guides without a map selection keep working with only the written address',async()=>{
 const r=await call('/api/guias','POST',{requestId:crypto.randomUUID(),pedidos:[pedido({punto:'Otro punto'})]},`origen_cliente=${token}`);
 assert.equal(r.status,201);
 const row=latest();assert.equal(row.delivery_lat,null);assert.equal(row.delivery_place_id,null);
});
test('invalid coordinates or place identifiers are rejected without creating a guide',async()=>{
 const before=sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n;
 for(const ubicacion of [{lat:120,lng:0},{lat:0,lng:'x'},{placeId:'<script>',lat:0,lng:0}]){
  const r=await call('/api/guias','POST',{requestId:crypto.randomUUID(),pedidos:[pedido({punto:`P ${Math.random()}`,ubicacion})]},`origen_cliente=${token}`);
  assert.ok(r.status>=400);
 }
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,before);
 assert.equal((await call('/api/guias','PATCH',{id:guideId,deliveryLocation:{lat:0,lng:200}},adminCookie('test-admin'))).status,400);
});
test('administrators can move the pin; typing a new address without choosing a place clears the old point',async()=>{
 const admin=adminCookie('test-admin');
 let r=await call('/api/guias','PATCH',{id:guideId,deliveryLocation:{placeId:null,lat:-2.18,lng:-79.9}},admin);
 assert.equal(r.status,200,await r.clone().text());
 const moved=sqlite.prepare('SELECT delivery_place_id,delivery_lat FROM delivery_requests WHERE id=?').get(guideId);
 assert.deepEqual([moved.delivery_place_id,moved.delivery_lat],[null,-2.18]);
 r=await call('/api/guias','PATCH',{id:guideId,deliveryAddress:'Otra dirección escrita a mano'},admin);
 assert.equal(r.status,200);
 assert.equal(sqlite.prepare('SELECT delivery_lat FROM delivery_requests WHERE id=?').get(guideId).delivery_lat,null);
 r=await call('/api/guias','PATCH',{id:guideId,deliveryAddress:'Av. del Bombero km 6.5',deliveryLocation:supermaxi},admin);
 assert.equal((await r.json()).guia.deliveryPlaceId,supermaxi.placeId);
 r=await call('/api/guias','PATCH',{id:guideId,notes:'Solo cambia la nota'},admin);
 assert.equal((await r.json()).guia.deliveryLat,-2.1700123,'unrelated edits keep the location');
});
test('map links open the exact place when it exists and fall back to the written address',()=>{
 const exact=new URL(googleMapsUrl({deliveryAddress:'x',deliveryPlaceId:'abc',deliveryLat:-2.1,deliveryLng:-79.9}));
 assert.equal(exact.searchParams.get('query'),'-2.1,-79.9');assert.equal(exact.searchParams.get('query_place_id'),'abc');
 assert.equal(new URL(googleMapsUrl({deliveryAddress:'Calle 1 & 2',deliveryLat:null,deliveryLng:null})).searchParams.get('query'),'Calle 1 & 2');
 assert.match(wazeUrl({deliveryLat:-2.1,deliveryLng:-79.9}),/ll=-2\.1,-79\.9/);
});
