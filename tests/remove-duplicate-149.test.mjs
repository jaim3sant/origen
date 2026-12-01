import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { removeAuthorizedDuplicate149 } from '../lib/remove-duplicate-149.ts';
function setup() {
 const sqlite = new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE delivery_requests(id INTEGER PRIMARY KEY,guide_code TEXT,company TEXT,delivery_point TEXT,delivery_address TEXT,boxes INTEGER,scheduled_at TEXT,notes TEXT,status TEXT,tracking_token TEXT,updated_at INTEGER,sheet_sync_pending INTEGER,sheet_sync_operations TEXT); CREATE TABLE guide_deletion_audit(guide_code TEXT PRIMARY KEY,retained_guide_code TEXT,snapshot TEXT,deleted_at INTEGER)`);
 for (const id of [148,149]) sqlite.prepare('INSERT INTO delivery_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,`ORI-2026-000${id}`,'Violeta','Evento','Blue Bay',4,'2026-10-01T12:00','Notas','Confirmada',`token${id}`,100,0,'[]');
 const db = {prepare(sql){return {first:async()=>sqlite.prepare(sql).get(),bind(...args){return {first:async()=>sqlite.prepare(sql).get(...args),sql,args}}}},async batch(stmts){sqlite.exec('BEGIN');try { for(const s of stmts)sqlite.prepare(s.sql).run(...s.args);sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {sqlite,db};
}
test('only 149 is deleted, audit retained, repeated execution is safe',async()=>{const {sqlite,db}=setup();await removeAuthorizedDuplicate149(db);await removeAuthorizedDuplicate149(db);assert.equal(sqlite.prepare('SELECT id FROM delivery_requests').get().id,148);const audit=sqlite.prepare('SELECT * FROM guide_deletion_audit').get();assert.equal(JSON.parse(audit.snapshot).id,149);assert.equal(audit.retained_guide_code,'ORI-2026-000148');});
test('changed or pending guide cannot be deleted',async()=>{const {sqlite,db}=setup();sqlite.exec('UPDATE delivery_requests SET boxes=5 WHERE id=149');await assert.rejects(removeAuthorizedDuplicate149(db));assert.equal(sqlite.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,2);});
