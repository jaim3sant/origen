import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { INSERT_GUIDE_SQL, DUPLICATE_WINDOW_MS, creationHash } from '../lib/creation-dedup.ts';
const setup = () => {
 const db = new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE delivery_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, scheduled_at TEXT, notes TEXT, service_type TEXT, guide_type TEXT NOT NULL DEFAULT 'Envío', return_reason TEXT, return_destination TEXT, return_address TEXT NOT NULL DEFAULT '', creation_source TEXT, tracking_token TEXT, created_at INTEGER, updated_at INTEGER, creation_key TEXT UNIQUE, creation_fingerprint TEXT, status TEXT DEFAULT 'Solicitada'); CREATE TABLE guide_creation_receipts(creation_key TEXT PRIMARY KEY, guide_id INTEGER)`);
 const insert = (key, fingerprint='identical', now=1000000, company='Violeta', boxes=4) => db.prepare(INSERT_GUIDE_SQL).get(company,'Evento','Blue Bay',boxes,'2026-10-01T12:00','Notas',null,'Envío',null,null,'','Cliente',crypto.randomUUID(),now,now,key,fingerprint,key,key,company,fingerprint,now-DUPLICATE_WINDOW_MS);
 return {db,insert};
};
test('retries use one durable creation key even after five minutes',()=>{const {db,insert}=setup();assert.ok(insert('attempt'));assert.equal(insert('attempt','identical',2000000),undefined);assert.equal(db.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,1);});
test('independent duplicate submissions within five minutes create one guide',()=>{const {db,insert}=setup();assert.ok(insert('first'));assert.equal(insert('retry','identical',1027500),undefined);assert.equal(db.prepare('SELECT count(*) AS n FROM delivery_requests').get().n,1);});
test('different deliveries, companies and later legitimate repeats are accepted',()=>{const {insert}=setup();assert.ok(insert('first'));assert.ok(insert('different','changed'));assert.ok(insert('company','identical',1000000,'Wipala'));assert.ok(insert('later','identical',1300001));});
test('cancelled delivery can be resubmitted with a new attempt',()=>{const {db,insert}=setup();insert('first');db.exec("UPDATE delivery_requests SET status='Cancelada'");assert.ok(insert('second'));});
test('canonical hash remains stable and distinguishes changed input',async()=>{assert.equal(await creationHash(['Violeta',{boxes:4}]),await creationHash(['Violeta',{boxes:4}]));assert.notEqual(await creationHash(['Violeta',{boxes:4}]),await creationHash(['Violeta',{boxes:5}]));});

test('a reused submission receipt remains a retry after the time window',()=>{const {db,insert}=setup();const first=insert('original');db.prepare('INSERT INTO guide_creation_receipts VALUES (?, ?)').run('retry',first.id);assert.equal(insert('retry','identical',2000000),undefined);});
