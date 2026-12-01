import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createClientToken } from '../lib/client-auth.ts';
import { adminCookie, seedAdmin, seedClient } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec("CREATE TABLE driver_access_settings(id INTEGER PRIMARY KEY,legacy_enabled INTEGER NOT NULL DEFAULT 1)");
sqlite.exec(`CREATE TABLE delivery_requests(id INTEGER PRIMARY KEY,guide_code TEXT,company TEXT,delivery_point TEXT,scheduled_at TEXT,status TEXT,tracking_token TEXT);`);
for (const [id,company,status,date] of [[1,'Wipala','Solicitada','2026-09-01T08:00'],[2,'Violeta','Confirmada','2026-09-01T08:00'],[3,'Wipala','Entregada','2026-09-01T08:00'],[4,'Violeta','Confirmada',''],[5,'Wipala','En ruta','2026-09-02T08:00']]) sqlite.prepare('INSERT INTO delivery_requests VALUES (?,?,?,?,?,?,?)').run(id,`ORI-${id}`,company,'Destino',date,status,`tracking-${id}`);
const queries=[];
sqlite.exec(readFileSync(new URL('../drizzle/0013_dizzy_aqueduct.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0014_amusing_warpath.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0015_famous_living_mummy.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../drizzle/0016_dashing_zaladane.sql',import.meta.url),'utf8'));
function prepared(sql,args=[]) {
 queries.push(sql);
 if (!/^\s*select\b/i.test(sql)) throw new Error('Mutation forbidden in alert endpoint');
 return {bind(...values){return prepared(sql,values)},async first(){return sqlite.prepare(sql).get(...args)??null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async raw(){const stmt=sqlite.prepare(sql);stmt.setReturnArrays(true);return stmt.all(...args)}};
}
const env={DB:{prepare:prepared},ASSETS:{fetch:async()=>new Response('',{status:404})},ORIGEN_SESSION_SECRET:'isolated-admin',ORIGEN_DRIVER_SESSION_SECRET:'isolated-driver',ORIGEN_CLIENT_AUTH_SECRET:'isolated-client'};
const ctx={waitUntil(){throw new Error('Alert polling must not schedule background writes')},passThroughOnException(){}};
async function request(scope,cookie='') { return worker.fetch(new Request(`http://localhost/api/guias/alerts?scope=${scope}`,{headers:{cookie}}),env,ctx); }
test('alert endpoint rejects anonymous and cross-role requests before reading operational rows',async()=>{for(const scope of ['admin','client','driver'])assert.equal((await request(scope)).status,401);assert.equal((await request('admin','origen_driver=isolated-driver')).status,401);assert.equal((await request('driver',adminCookie('isolated-admin'))).status,401);});
test('admin gets all overdue guides plus missing dates, even if historical list has limits',async()=>{const r=await request('admin',adminCookie('isolated-admin'));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');const data=await r.json();assert.deepEqual(data.alerts.map(g=>g.id),[1,2,5,4]);});
seedClient(sqlite,'Wipala','Wipala');
test('client session is scoped to its own company, ignoring spoofed query companies',async()=>{globalThis.__ORIGEN_CLIENT_AUTH_SECRET__=env.ORIGEN_CLIENT_AUTH_SECRET;const token=await createClientToken('Wipala','Wipala');const r=await worker.fetch(new Request('http://localhost/api/guias/alerts?scope=client&company=Violeta',{headers:{cookie:`origen_cliente=${token}`}}),env,ctx);assert.equal(r.status,200);assert.deepEqual((await r.json()).alerts.map(g=>g.id),[1,5]);});
test('driver sees operational overdue guides, including requested, excluding completed and unscheduled ones',async()=>{const r=await request('driver','origen_driver=isolated-driver');assert.equal(r.status,200);assert.deepEqual((await r.json()).alerts.map(g=>g.id),[1,2,5]);assert.ok(queries.every(q=>/^\s*select\b/i.test(q)));});
