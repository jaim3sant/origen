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
 return {bind(...values){return prepared(sql,values)},async run(){sqlite.prepare(sql).run(...args);return {success:true}},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'test-admin',ORIGEN_DRIVER_SESSION_SECRET:'test-driver',ORIGEN_CLIENT_AUTH_SECRET:'test-client'};
const ctx={waitUntil(p){p.catch(()=>{})},passThroughOnException(){}};
globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;
seedClient(sqlite,'test-pink','The Pink Stuff');
const token=await createClientToken('test-pink','The Pink Stuff');
async function submit(cookie,company) {
 return worker.fetch(new Request('http://localhost/api/guias',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({company,requestId:crypto.randomUUID(),pedidos:[{punto:'Destino de prueba',direccion:'Calle de prueba',cajas:1,fechaHora:'2026-10-15T10:00'}]})}),env,ctx);
}
test('client submission works with simultaneous admin and client sessions',async()=>{
 const r=await submit(`${adminCookie('test-admin')}; origen_cliente=${token}`);
 assert.equal(r.status,201,JSON.stringify(await r.clone().json()));
 const row=sqlite.prepare('SELECT company,creation_source,sheet_sync_operations FROM delivery_requests ORDER BY id DESC LIMIT 1').get();
 assert.equal(row.company,'The Pink Stuff');assert.equal(row.creation_source,'Cliente');
 assert.equal(JSON.parse(row.sheet_sync_operations)[0].changes.empresa,'The Pink Stuff');
});
test('administrative creation still uses its explicit selected company with both sessions',async()=>{
 const r=await submit(`${adminCookie('test-admin')}; origen_cliente=${token}`,'Cliente puntual');
 assert.equal(r.status,201,JSON.stringify(await r.clone().json()));
 const row=sqlite.prepare('SELECT company,creation_source FROM delivery_requests ORDER BY id DESC LIMIT 1').get();
 assert.equal(row.company,'Cliente puntual');assert.equal(row.creation_source,'Administración Origen');
});
test('client cannot select another company through the request body',async()=>{
 const r=await submit(`origen_cliente=${token}`,'Otra empresa');assert.equal(r.status,201);
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM delivery_requests WHERE company = 'Otra empresa'").get().n,0);
});
test('anonymous requests and admin-only requests without company cannot create guides',async()=>{
 assert.equal((await submit('')).status,401);
 assert.equal((await submit(adminCookie('test-admin'))).status,401);
});
