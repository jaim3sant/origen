import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { adminCookie, seedAdmin, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec(`CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, creation_key TEXT, creation_fingerprint TEXT, guide_code TEXT, tracking_token TEXT,
 company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, boxes_delivered INTEGER,
 scheduled_at TEXT, notes TEXT, service_type TEXT, creation_source TEXT, status TEXT, delivered_at INTEGER,
 created_at INTEGER, updated_at INTEGER, sheet_sync_pending INTEGER DEFAULT 0, sheet_sync_attempts INTEGER DEFAULT 0,
 sheet_last_attempt_at INTEGER, sheet_sync_operations TEXT DEFAULT '[]', sheet_sync_observability TEXT DEFAULT '[]',
 sheet_sync_lock_token TEXT, sheet_sync_lock_until INTEGER);`);
sqlite.exec(DELIVERY_LOCATION_SQL);
const insert = sqlite.prepare(`INSERT INTO delivery_requests(id,guide_code,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
// Creadas en un orden distinto al de su fecha programada, como en producción.
const seed = [[1, '2026-10-10T08:00', 'Cancelada'], [2, '2026-11-10T11:00', 'Cancelada'], [3, '2026-11-05T12:00', 'Rechazada'], [4, '2026-11-10T12:00', 'Cancelada'], [5, '2026-11-06T10:00', 'Confirmada']];
for (const [id, scheduledAt, status] of seed) insert.run(id, `ORI-2026-00000${id}`, 'Empresa', 'Destino', 'Calle', 2, scheduledAt, '', status, id, id);
function prepared(sql, args = []) {
  return { bind(...values) { return prepared(sql, values); }, async run() { const r = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; }, async first() { return sqlite.prepare(sql).get(...args) ?? null; }, async all() { return { results: sqlite.prepare(sql).all(...args) }; }, async raw() { const stmt = sqlite.prepare(sql); stmt.setReturnArrays(true); return stmt.all(...args); } };
}
const background = [];
const env = { DB: { prepare: prepared }, ASSETS: { fetch: async () => new Response('', { status: 404 }) }, ORIGEN_SESSION_SECRET: 'status-admin', ORIGEN_SHEETS_WEBHOOK_URL: 'https://sheets.invalid/exec', ORIGEN_SHEETS_SECURITY_KEY: 'test-key' };
const ctx = { waitUntil(p) { background.push(p); }, passThroughOnException() {} };
const call = (path, method = 'GET', body) => worker.fetch(new Request(`http://localhost${path}`, { method, headers: { cookie: adminCookie('status-admin'), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, ctx);

test('a status filter lists guides by scheduled date, newest first; the unfiltered list keeps creation order', async () => {
  let d = await (await call('/api/guias?status=Cancelada')).json();
  assert.deepEqual(d.guias.map(g => g.id), [4, 2, 3, 1]);
  d = await (await call('/api/guias')).json();
  assert.deepEqual(d.guias.map(g => g.id), [5, 4, 3, 2, 1]);
});

test('changing a status answers without waiting for Google Sheets and still delivers the queued operation', async () => {
  const realFetch = globalThis.fetch;
  let release, sheetCalls = 0;
  const sheetsAnswer = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async (_url, init) => {
    sheetCalls++;
    const { operation } = JSON.parse(init.body);
    await sheetsAnswer;
    return Response.json({ operationId: operation.operationId, status: 'applied', verifiedValues: operation.changes });
  };
  try {
    const r = await call('/api/guias', 'PATCH', { id: 5, status: 'Retirada' });
    assert.equal(r.status, 200, await r.clone().text());
    const d = await r.json();
    assert.equal(d.guia.status, 'Retirada');
    assert.equal(d.sheetSync, 'queued');
    const row = () => sqlite.prepare('SELECT status,sheet_sync_pending,sheet_sync_operations FROM delivery_requests WHERE id=5').get();
    assert.equal(row().status, 'Retirada');
    assert.equal(JSON.parse(row().sheet_sync_operations)[0].changes.estado, 'Retirada');
    release();
    await Promise.all(background);
    assert.ok(sheetCalls >= 1);
    assert.equal(row().sheet_sync_operations, '[]');
    assert.equal(row().sheet_sync_pending, 0);
  } finally { globalThis.fetch = realFetch; }
});
