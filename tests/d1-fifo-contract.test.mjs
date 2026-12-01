import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("D1 queue SQL appends and removes strictly from FIFO head", () => {
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE delivery_requests (id INTEGER PRIMARY KEY, sheet_sync_operations TEXT NOT NULL DEFAULT '[]', sheet_sync_pending INTEGER NOT NULL DEFAULT 1, sheet_sync_observability TEXT NOT NULL DEFAULT '[]')`);
  db.prepare("INSERT INTO delivery_requests(id) VALUES (?)").run(1);
  const append=db.prepare(`UPDATE delivery_requests SET sheet_sync_operations=json_insert(sheet_sync_operations,'$[#]',json(?)),sheet_sync_pending=1 WHERE id=?`);
  const first={contractVersion:1,operationId:"fifo-create",operationType:"create",codigoGuia:"ORI-TEST-000010",changes:{estado:"Solicitada"}};
  const second={contractVersion:1,operationId:"fifo-update",operationType:"update",codigoGuia:"ORI-TEST-000010",changes:{estado:"Confirmada"}};
  append.run(JSON.stringify(first),1);
  append.run(JSON.stringify(second),1);
  let row=db.prepare("SELECT sheet_sync_operations FROM delivery_requests WHERE id=1").get();
  assert.deepEqual(JSON.parse(row.sheet_sync_operations),[first,second]);
  db.prepare(`UPDATE delivery_requests SET sheet_sync_operations=json_remove(sheet_sync_operations,'$[0]'),sheet_sync_pending=CASE WHEN json_array_length(json_remove(sheet_sync_operations,'$[0]'))=0 THEN 0 ELSE 1 END WHERE id=?`).run(1);
  row=db.prepare("SELECT sheet_sync_operations,sheet_sync_pending FROM delivery_requests WHERE id=1").get();
  assert.deepEqual(JSON.parse(row.sheet_sync_operations),[second]);
  assert.equal(row.sheet_sync_pending,1);
  db.close();
});

test("observability migration is non-destructive and defaults existing guides to empty history", () => {
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE delivery_requests (id INTEGER PRIMARY KEY, guide_code TEXT, sheet_sync_operations TEXT NOT NULL DEFAULT '[]')`);
  db.prepare("INSERT INTO delivery_requests(id,guide_code,sheet_sync_operations) VALUES (?,?,?)").run(98,"ORI-2026-000098",JSON.stringify([{codigoGuia:"ORI-2026-000098",fechaConfirmacion:"2026-09-15T18:48:00.000Z"}]));
  db.exec(`ALTER TABLE delivery_requests ADD sheet_sync_observability text DEFAULT '[]' NOT NULL`);
  const row=db.prepare("SELECT sheet_sync_operations,sheet_sync_observability FROM delivery_requests WHERE id=98").get();
  assert.deepEqual(JSON.parse(row.sheet_sync_operations),[{codigoGuia:"ORI-2026-000098",fechaConfirmacion:"2026-09-15T18:48:00.000Z"}]);
  assert.deepEqual(JSON.parse(row.sheet_sync_observability),[]);
  db.close();
});
