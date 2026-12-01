import { getRawDb } from "../../../db";
import { isAdmin } from "../../../lib/admin-auth";
import { isDriver } from "../../../lib/driver-auth";
import { getClientSession } from "../../../lib/client-auth";
import "../../../lib/delivery-proof";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("guia");
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!code || code.length > 80) return Response.json({ error: "Guía inválida" }, { status: 400, headers });
  const guide = await getRawDb().prepare("SELECT id, company, tracking_token, status FROM delivery_requests WHERE guide_code = ?")
    .bind(code).first<{ id: number; company: string; tracking_token: string | null; status: string }>();
  const token = params.get("token");
  const tracked = Boolean(guide?.tracking_token && token && token.length >= 20 && token === guide.tracking_token);
  const internal = (await isAdmin(request)) || (await isDriver(request));
  const client = !internal && !tracked ? await getClientSession(request) : null;
  if (!guide || !(internal || tracked || (client && client.company === guide.company)))
    return Response.json({ error: "Comprobante no disponible" }, { status: 404, headers });
  type Proof = { object_key: string; mime_type: string; size_bytes: number; uploaded_at: number };
  const proofs = guide.status === "Entregada" ? ((await getRawDb().prepare("SELECT object_key, mime_type, size_bytes, uploaded_at FROM delivery_proofs WHERE guide_id = ? ORDER BY rowid")
    .bind(guide.id).all<Proof>()).results ?? []) : [];
  if (params.get("info") === "1") return Response.json({ available: proofs.length > 0, uploadedAt: proofs[0]?.uploaded_at ?? null, count: proofs.length }, { headers });
  if (!proofs.length) return Response.json({ error: "Esta guía no tiene fotografía de entrega registrada." }, { status: 404, headers });
  // foto=1 es la primera; sin el parámetro se entrega la primera (enlaces anteriores).
  const index = params.has("foto") ? Number(params.get("foto")) : 1;
  const proof = Number.isInteger(index) && index >= 1 ? proofs[index - 1] : undefined;
  if (!proof) return Response.json({ error: "Fotografía no encontrada." }, { status: 404, headers });
  const bucket = globalThis.__ORIGEN_PROOF_BUCKET__;
  if (!bucket) return Response.json({ error: "No se pudo cargar el comprobante. Reintenta." }, { status: 503, headers });
  const file = await bucket.get(proof.object_key);
  if (!file) return Response.json({ error: "No se pudo cargar el comprobante. Reintenta." }, { status: 503, headers });
  return new Response(file.body, { headers: { ...headers, "Content-Type": proof.mime_type, "Content-Length": String(proof.size_bytes), "Content-Disposition": "inline" } });
}
