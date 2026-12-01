import { eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { deliveryRequests } from "../../../../db/schema";
import { isAdmin } from "../../../../lib/admin-auth";
import { reconcilePendingSheetGuide } from "../../../../lib/sheet-reconciliation";

const MAX_OPERATIONS_PER_RECONCILIATION = 5;

export async function POST(request: Request) {
  if (!(await isAdmin(request))) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ error: "Origen no permitido" }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Contenido inválido" }, { status: 415 });
  }

  try {
    const body = await request.json() as { codigoGuia?: string };
    if (!body.codigoGuia || !/^ORI-\d{4}-\d{6}$/.test(body.codigoGuia)) {
      return Response.json({ error: "Código de guía inválido" }, { status: 400 });
    }
    const [guide] = await getDb().select({ id: deliveryRequests.id })
      .from(deliveryRequests).where(eq(deliveryRequests.guideCode, body.codigoGuia)).limit(1);
    if (!guide) return Response.json({ error: "Guía no encontrada" }, { status: 404 });

    const result = await reconcilePendingSheetGuide(guide.id, MAX_OPERATIONS_PER_RECONCILIATION);
    if (result.status === "busy") {
      return Response.json({ ok: false, sheetSync: "busy" }, { status: 409 });
    }
    return Response.json({
      ok: true,
      sheetSync: result.status === "synced" ? "synced" : "pending",
      processed: result.processed,
      remaining: result.remaining,
    });
  } catch (error) {
    console.error(`Reconciliacion administrativa Sheets: ${error instanceof Error ? error.name : "error desconocido"}`);
    return Response.json({ error: "No se pudo reconciliar la guía" }, { status: 500 });
  }
}
