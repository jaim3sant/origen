import { getRawDb } from "../db";
import { createSheetOperationV1 } from "./google-sheets-sync";

declare global {
  var __ORIGEN_PROOF_BUCKET__: R2Bucket | undefined;
}
export class ProofError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_FORM_BYTES = 5 * 1024 * 1024;

// Read at most the accepted form size, even when Content-Length is absent.
export async function readDeliveryForm(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_FORM_BYTES) throw new ProofError("La foto es demasiado grande. Usa una imagen de hasta 4 MB.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new ProofError("Selecciona una foto de la entrega.");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FORM_BYTES) { await reader.cancel(); throw new ProofError("La foto es demasiado grande. Usa una imagen de hasta 4 MB.", 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return await new Request(request.url, { method: "POST", headers: { "content-type": request.headers.get("content-type")! }, body: bytes }).formData(); }
  catch { throw new ProofError("No se pudo leer la foto. Selecciónala otra vez."); }
}

export async function validateDeliveryPhoto(photo: unknown) {
  if (!(photo instanceof File) || photo.size === 0) throw new ProofError("Debes subir una foto del producto entregado antes de confirmar la entrega.");
  if (photo.size > MAX_PHOTO_BYTES) throw new ProofError("La foto debe pesar como máximo 4 MB.", 413);
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const jpeg = bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  const png = bytes.length > 24 && [137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n);
  const webp = bytes.length > 16 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP";
  if (!((photo.type === "image/jpeg" && jpeg) || (photo.type === "image/png" && png) || (photo.type === "image/webp" && webp)))
    throw new ProofError("La foto debe ser una imagen JPG, PNG o WebP válida.");
  return { bytes, mimeType: photo.type };
}

type GuideVersion = { id: number; status: string; updatedAt: Date; guideCode: string | null; scheduledAt: string; notes: string };
export async function saveDeliveryWithProof(current: GuideVersion, photo: unknown, notes: string, routingRevision?: string) {
  const validated = await validateDeliveryPhoto(photo);
  const bucket = globalThis.__ORIGEN_PROOF_BUCKET__;
  if (!bucket) throw new ProofError("No se puede guardar el comprobante en este momento. Reintenta; la guía sigue sin cerrar.", 503);
  const key = `delivery-proofs/${current.id}/${crypto.randomUUID()}`;
  const db = getRawDb();
  const previous = await db.prepare("SELECT object_key FROM delivery_proofs WHERE guide_id = ?").bind(current.id).first<{ object_key: string }>();
  try { await bucket.put(key, validated.bytes, { httpMetadata: { contentType: validated.mimeType } }); }
  catch (error) {
    console.error("Fallo al subir comprobante a R2", { guideId: current.id, bytes: validated.bytes.byteLength, error });
    throw new ProofError("No se pudo subir la foto. La guía sigue sin cerrar; reintenta.", 503);
  }
  const now = Date.now();
  const operation = current.guideCode ? JSON.stringify(createSheetOperationV1({
    operationType: "update", codigoGuia: current.guideCode,
    changes: { estado: "Entregada", fechaEntregaReal: new Date(now).toISOString(),
      ...(current.scheduledAt ? { fechaProgramada: current.scheduledAt } : {}),
      ...(notes !== current.notes ? { notas: notes } : {}),
    },
  })) : null;
  // D1 batch is atomic: the proof and the delivered status commit together.
  // Both statements check the guide version, so concurrent edits cannot be lost.
  const results = await db.batch([
    db.prepare(`INSERT INTO delivery_proofs(guide_id, object_key, mime_type, size_bytes, uploaded_at)
      SELECT id, ?, ?, ?, ? FROM delivery_requests WHERE id = ? AND status = ? AND updated_at = ? AND (? IS NULL OR COALESCE((SELECT revision FROM routing_state WHERE id=1), 'initial') = ?)
      ON CONFLICT(guide_id) DO UPDATE SET object_key = excluded.object_key, mime_type = excluded.mime_type, size_bytes = excluded.size_bytes, uploaded_at = excluded.uploaded_at`)
      .bind(key, validated.mimeType, validated.bytes.byteLength, now, current.id, current.status, current.updatedAt.getTime(), routingRevision ?? null, routingRevision ?? null),
    db.prepare(`UPDATE delivery_requests SET status = 'Entregada', notes = ?, delivered_at = ?, updated_at = ?,
      sheet_sync_operations = CASE WHEN ? IS NOT NULL THEN json_insert(CASE WHEN json_valid(sheet_sync_operations) THEN sheet_sync_operations ELSE '[]' END, '$[#]', json(?)) ELSE sheet_sync_operations END,
      sheet_sync_pending = CASE WHEN ? IS NOT NULL THEN 1 ELSE sheet_sync_pending END
      WHERE id = ? AND status = ? AND updated_at = ? AND EXISTS(SELECT 1 FROM delivery_proofs WHERE guide_id = ? AND object_key = ?) AND (? IS NULL OR COALESCE((SELECT revision FROM routing_state WHERE id=1), 'initial') = ?)`)
      .bind(notes, now, now, operation, operation, operation, current.id, current.status, current.updatedAt.getTime(), current.id, key, routingRevision ?? null, routingRevision ?? null),
  ]);
  if (results[1].meta.changes !== 1) {
    await bucket.delete(key).catch(()=>{});
    throw new ProofError("La guía cambió mientras subías la foto. Actualiza y revisa su estado.", 409);
  }
  // Never delete a newly uploaded object after an uncertain database result.
  if (previous?.object_key && previous.object_key !== key) await bucket.delete(previous.object_key).catch(()=>{});
  return new Date(now);
}
