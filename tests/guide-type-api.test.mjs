import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createClientToken } from '../lib/client-auth.ts';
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
 return {bind(...values){return prepared(sql,values)},async run(){const result=sqlite.prepare(sql).run(...args);return {success:true,meta:{changes:Number(result.changes)}}},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin',ORIGEN_DRIVER_SESSION_SECRET:'test-driver',ORIGEN_CLIENT_AUTH_SECRET:'test-client'};
const ctx={waitUntil(p){p.catch(()=>{})},passThroughOnException(){}};
globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;
seedClient(sqlite,'test-pink','The Pink Stuff');
const token=await createClientToken('test-pink','The Pink Stuff');
const create=(pedido,cookie=`origen_cliente=${token}`,company)=>worker.fetch(new Request('http://localhost/api/guias',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({company,requestId:crypto.randomUUID(),pedidos:[{punto:'Local Norte',direccion:'Av. Siempre Viva',cajas:2,fechaHora:'2026-10-15T10:00',...pedido}]})}),env,ctx);
const last=()=>sqlite.prepare('SELECT id,guide_type,sheet_sync_operations FROM delivery_requests ORDER BY id DESC LIMIT 1').get();
const patch=body=>worker.fetch(new Request('http://localhost/api/guias',{method:'PATCH',headers:{cookie:adminCookie('test-admin'),'content-type':'application/json'},body:JSON.stringify(body)}),env,ctx);
test('guides default to Envío and keep the type chosen by client or administration',async()=>{
 assert.equal((await create({})).status,201);assert.equal(last().guide_type,'Envío');
 assert.equal((await create({tipoGuia:'Devolución',punto:'Supermaxi Norte',motivoDevolucion:'Caducados'})).status,201);assert.equal(last().guide_type,'Devolución');
 assert.equal((await create({tipoGuia:'Envío',punto:'Proveedor'},adminCookie('test-admin'),'Cliente puntual')).status,201);assert.equal(last().guide_type,'Envío');
});
test('an unknown guide type is rejected without creating a guide',async()=>{
 const before=sqlite.prepare('SELECT COUNT(*) AS n FROM delivery_requests').get().n;
 for(const tipoGuia of ['Mudanza','devolucion','',null])assert.notEqual((await create({tipoGuia,punto:`Inválido ${tipoGuia}`})).status,201);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM delivery_requests').get().n,before);
});
test('the guide type reaches Google Sheets only once the Apps Script is enabled for it',async()=>{
 assert.equal((await create({tipoGuia:'Devolución',punto:'Sin bandera',motivoDevolucion:'Documental'})).status,201);
 assert.equal('tipoGuia' in JSON.parse(last().sheet_sync_operations)[0].changes,false);
 env.ORIGEN_SHEETS_GUIDE_TYPE='1';
 try{
  assert.equal((await create({tipoGuia:'Devolución',punto:'Con bandera',motivoDevolucion:'Documental'})).status,201);
  assert.equal(JSON.parse(last().sheet_sync_operations)[0].changes.tipoGuia,'Devolución');
  assert.equal((await create({punto:'Envío con bandera'})).status,201);
  assert.equal(JSON.parse(last().sheet_sync_operations)[0].changes.tipoGuia,'Envío');
 }finally{delete env.ORIGEN_SHEETS_GUIDE_TYPE}
});
test('administration can correct the guide type and invalid values are refused',async()=>{
 const {id}=last();
 assert.equal((await patch({id,guideType:'Otro'})).status,400);
 const r=await patch({id,guideType:'Devolución',returnReason:'Caducados'});assert.equal(r.status,200,await r.clone().text());
 assert.equal(last().guide_type,'Devolución');assert.equal((await r.json()).guia.guideType,'Devolución');
});
const returnRow=()=>sqlite.prepare('SELECT guide_type,return_reason,return_destination,return_address,sheet_sync_operations FROM delivery_requests ORDER BY id DESC LIMIT 1').get();
test('a return records its reason and destination, defaulting to the client warehouse',async()=>{
 assert.equal((await create({tipoGuia:'Devolución',punto:'Coral Ceibos',motivoDevolucion:'Documental'})).status,201);
 assert.deepEqual({...returnRow(),sheet_sync_operations:undefined},{guide_type:'Devolución',return_reason:'Documental',return_destination:'Bodega del cliente',return_address:'',sheet_sync_operations:undefined});
 assert.equal((await create({tipoGuia:'Devolución',punto:'Coral Alborada',motivoDevolucion:'Caducados',destinoDevolucion:'Otra dirección',direccionDestino:'  Sucursal Samborondón  '},adminCookie('test-admin'),'Cliente puntual')).status,201);
 assert.equal(returnRow().return_destination,'Otra dirección');assert.equal(returnRow().return_address,'Sucursal Samborondón');
 assert.equal((await create({tipoGuia:'Devolución',punto:'Mi Comisariato',motivoDevolucion:'Caducados',destinoDevolucion:'Desechar'})).status,201);
 assert.equal(returnRow().return_destination,'Desechar');
});
test('incoherent return details are rejected',async()=>{
 const before=sqlite.prepare('SELECT COUNT(*) AS n FROM delivery_requests').get().n;
 for(const pedido of [
  {tipoGuia:'Devolución',punto:'Sin motivo'},
  {tipoGuia:'Devolución',punto:'Motivo raro',motivoDevolucion:'Otro'},
  {tipoGuia:'Devolución',punto:'Documental a la basura',motivoDevolucion:'Documental',destinoDevolucion:'Desechar'},
  {tipoGuia:'Devolución',punto:'Sin dirección',motivoDevolucion:'Caducados',destinoDevolucion:'Otra dirección',direccionDestino:' '},
 ]){const r=await create(pedido);assert.notEqual(r.status,201,pedido.punto);}
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM delivery_requests').get().n,before);
 assert.equal((await create({tipoGuia:'Envío',punto:'Envío ignora motivo',motivoDevolucion:'Caducados',destinoDevolucion:'Desechar'})).status,201);
 assert.deepEqual([returnRow().return_reason,returnRow().return_destination],[null,null]);
});
test('return details reach Google Sheets with the type once enabled',async()=>{
 env.ORIGEN_SHEETS_GUIDE_TYPE='1';
 try{
  assert.equal((await create({tipoGuia:'Devolución',punto:'Supermaxi',motivoDevolucion:'Caducados',destinoDevolucion:'Desechar'})).status,201);
  const changes=JSON.parse(returnRow().sheet_sync_operations)[0].changes;
  assert.equal(changes.tipoGuia,'Devolución');assert.equal(changes.motivoDevolucion,'Caducados');assert.equal(changes.destinoDevolucion,'Desechar');
  assert.ok(!JSON.stringify(changes).includes('Sucursal'));
 }finally{delete env.ORIGEN_SHEETS_GUIDE_TYPE}
});
test('administration can turn a delivery into a return, validated as a whole, and back',async()=>{
 assert.equal((await create({punto:'Envío a corregir'})).status,201);
 const {id}=last();
 assert.equal((await patch({id,guideType:'Devolución'})).status,400);
 assert.equal((await patch({id,guideType:'Devolución',returnReason:'Documental',returnDestination:'Desechar'})).status,400);
 env.ORIGEN_SHEETS_GUIDE_TYPE='1';
 try{
  const r=await patch({id,guideType:'Devolución',returnReason:'Documental'});assert.equal(r.status,200,await r.clone().text());
  assert.deepEqual([returnRow().return_reason,returnRow().return_destination],['Documental','Bodega del cliente']);
  const ops=JSON.parse(returnRow().sheet_sync_operations);assert.deepEqual(ops.at(-1).changes,{tipoGuia:'Devolución',motivoDevolucion:'Documental',destinoDevolucion:'Bodega del cliente'});
  assert.equal((await patch({id,returnDestination:'Otra dirección'})).status,400);
  assert.equal((await patch({id,returnDestination:'Otra dirección',returnAddress:'Bodega sur'})).status,200);assert.equal(returnRow().return_address,'Bodega sur');
  assert.equal((await patch({id,guideType:'Envío'})).status,200);
  assert.deepEqual([returnRow().return_reason,returnRow().return_destination,returnRow().return_address],[null,null,'']);
  assert.deepEqual(JSON.parse(returnRow().sheet_sync_operations).at(-1).changes,{tipoGuia:'Envío',motivoDevolucion:'',destinoDevolucion:''});
 }finally{delete env.ORIGEN_SHEETS_GUIDE_TYPE}
});
test('Retiro is no longer a type of its own: an old page sending it creates a normal Envío guide',async()=>{
 assert.equal((await create({tipoGuia:'Retiro',punto:'Retiro en proveedor'})).status,201);
 assert.equal(last().guide_type,'Envío');
 const {id}=last();
 assert.equal((await patch({id,guideType:'Retiro'})).status,200);assert.equal(last().guide_type,'Envío');
});
