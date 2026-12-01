// Specific deletion explicitly requested by the owner on 2026-10-01. Keeps an
// audit snapshot and refuses deletion if the two deliveries or status changed.
export async function removeAuthorizedDuplicate149(db: D1Database) {
 const duplicate = await db.prepare("SELECT * FROM delivery_requests WHERE id = 149 AND guide_code = 'ORI-2026-000149'").first<Record<string, unknown>>();
 if (!duplicate) return;
 const retained = await db.prepare("SELECT * FROM delivery_requests WHERE id = 148 AND guide_code = 'ORI-2026-000148'").first<Record<string, unknown>>();
 const fields = ['company','delivery_point','delivery_address','boxes','scheduled_at','notes','status'];
 if (!retained || fields.some(f => retained[f] !== duplicate[f]) || duplicate.status !== 'Confirmada' || duplicate.sheet_sync_pending !== 0 || duplicate.sheet_sync_operations !== '[]') throw new Error('La guía 149 cambió: eliminación detenida');
 await db.batch([
  db.prepare("INSERT INTO guide_deletion_audit (guide_code, retained_guide_code, snapshot, deleted_at) VALUES (?, ?, ?, ?) ON CONFLICT(guide_code) DO NOTHING").bind('ORI-2026-000149', 'ORI-2026-000148', JSON.stringify(duplicate), Date.now()),
  db.prepare("DELETE FROM delivery_requests WHERE id = 149 AND guide_code = 'ORI-2026-000149' AND tracking_token = ? AND updated_at = ? AND sheet_sync_pending = 0 AND sheet_sync_operations = '[]' AND EXISTS (SELECT 1 FROM delivery_requests WHERE id = 148 AND guide_code = 'ORI-2026-000148' AND updated_at = ?) AND EXISTS (SELECT 1 FROM guide_deletion_audit WHERE guide_code = 'ORI-2026-000149')").bind(duplicate.tracking_token, duplicate.updated_at, retained.updated_at),
 ]);
}
