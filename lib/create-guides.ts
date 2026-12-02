import { getRawDb } from "../db";
import { buildGuidePlan, CreationSource, GuideInput, validateGuideInput } from "./guide-input";
import { creationHash, DUPLICATE_WINDOW_MS, INSERT_GUIDE_SQL } from "./creation-dedup";
export type { GuideInput } from "./guide-input";
type CreatedRow = { id: number; guide_code: string | null; tracking_token: string; created_at: number };
export async function createGuides(params: { company: string; pedidos: GuideInput[]; source: CreationSource; origin: string; registerCompany?: boolean; requestId?: string }) {
 const company = params.company.trim();
 if (!company || company.length > 120 || !params.pedidos.length || params.pedidos.length > 100) throw new Error("Solicitud inválida");
 if (params.requestId !== undefined && !/^[a-zA-Z0-9_-]{16,100}$/.test(params.requestId)) throw new Error("Identificador de solicitud inválido");
 const inputs = params.pedidos.map(validateGuideInput), db = getRawDb();
 const guias: Array<{ codigo: string; token: string; reused: boolean }> = [];
 const requestId = params.requestId ?? crypto.randomUUID();
 if (params.registerCompany) await db.prepare("INSERT INTO companies (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING").bind(company, Date.now()).run();
 for (const [index, input] of inputs.entries()) {
  const now = Date.now(), fingerprint = await creationHash([company, input]);
  const key = await creationHash([company, params.source, requestId, index, fingerprint]);
  const token = crypto.randomUUID().replaceAll("-", "");
  const inserted = await db.prepare(INSERT_GUIDE_SQL).bind(company, input.point, input.address, input.boxes, input.scheduledAt, input.notes, input.serviceType ?? null, input.guideType, input.returnReason, input.returnDestination, input.returnAddress, params.source, token, now, now, key, fingerprint, key, key, company, fingerprint, now - DUPLICATE_WINDOW_MS).first<CreatedRow>();
  const row = inserted ?? await db.prepare("SELECT * FROM delivery_requests WHERE id = (SELECT guide_id FROM guide_creation_receipts WHERE creation_key = ?) OR creation_key = ? OR (company = ? AND creation_fingerprint = ? AND created_at >= ? AND status != 'Cancelada') ORDER BY created_at DESC LIMIT 1").bind(key, key, company, fingerprint, now - DUPLICATE_WINDOW_MS).first<CreatedRow>();
  if (!row) throw new Error("No se pudo recuperar la solicitud. Reintenta con los mismos datos.");
  // La ubicación va aparte del INSERT deduplicado; un reintento la completa si faltó.
  if (input.location) await db.prepare("UPDATE delivery_requests SET delivery_place_id = ?, delivery_lat = ?, delivery_lng = ? WHERE id = ? AND delivery_lat IS NULL").bind(input.location.placeId, input.location.lat, input.location.lng, row.id).run();
  const plan = buildGuidePlan({ id: row.id, company, input, source: params.source, token: row.tracking_token, createdAt: new Date(row.created_at), origin: params.origin, operationId: `create-guide-${row.id}` });
  // The code and durable sync queue become visible together, even when concurrent
  // retries find the same just-inserted row. Sheets runs after the response.
  if (!row.guide_code) await db.prepare("UPDATE delivery_requests SET guide_code = ?, sheet_sync_operations = ?, sheet_sync_pending = 1 WHERE id = ? AND guide_code IS NULL").bind(plan.code, JSON.stringify([plan.sheetOperation]), row.id).run();
  await db.prepare("INSERT INTO guide_creation_receipts (creation_key, guide_id) VALUES (?, ?) ON CONFLICT(creation_key) DO NOTHING").bind(key, row.id).run();
  guias.push({ codigo: row.guide_code ?? plan.code, token: row.tracking_token, reused: !inserted });
 }
 return guias;
}
