export const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
export const INSERT_GUIDE_SQL = `
 INSERT INTO delivery_requests (company, delivery_point, delivery_address, boxes, scheduled_at, notes, service_type, guide_type, return_reason, return_destination, return_address, creation_source, tracking_token, created_at, updated_at, creation_key, creation_fingerprint)
 SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
 WHERE NOT EXISTS (SELECT 1 FROM guide_creation_receipts WHERE creation_key = ?)
 AND NOT EXISTS (SELECT 1 FROM delivery_requests WHERE creation_key = ? OR (company = ? AND creation_fingerprint = ? AND created_at >= ? AND status != 'Cancelada'))
 ON CONFLICT(creation_key) DO NOTHING RETURNING *`;
export async function creationHash(value: unknown) {
 const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
 return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
