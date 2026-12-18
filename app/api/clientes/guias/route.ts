import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import { deliveryRequests } from "../../../../db/schema";
import { getClientSession } from "../../../../lib/client-auth";
import { queueSheetOperation, type SheetSyncOutcome } from "../../../../lib/sheet-sync-state";
import { createSheetOperationV1 } from "../../../../lib/google-sheets-sync";

export async function GET(request: Request) {
  const session = await getClientSession(request);
  if (!session)
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  const requestedPage = new URL(request.url).searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,8}$/.test(requestedPage))
    return Response.json({ error: "Página inválida" }, { status: 400 });
  const scope = eq(deliveryRequests.company, session.company);
  const [totals] = await getDb().select({
    total: sql<number>`count(*)`,
    boxes: sql<number>`coalesce(sum(${deliveryRequests.boxes}), 0)`,
    delivered: sql<number>`coalesce(sum(case when ${deliveryRequests.status} = 'Entregada' then 1 else 0 end), 0)`,
  }).from(deliveryRequests).where(scope);
  const summary = { total: Number(totals.total), boxes: Number(totals.boxes), delivered: Number(totals.delivered) };
  const pageSize = 50;
  const totalPages = Math.max(1, Math.ceil(summary.total / pageSize));
  const page = Math.min(Number(requestedPage), totalPages);
  const rows = await getDb()
    .select({
      id: deliveryRequests.id,
      guideCode: deliveryRequests.guideCode,
      trackingToken: deliveryRequests.trackingToken,
      deliveryPoint: deliveryRequests.deliveryPoint,
      guideType: deliveryRequests.guideType,
      returnReason: deliveryRequests.returnReason,
      returnDestination: deliveryRequests.returnDestination,
      returnAddress: deliveryRequests.returnAddress,
      deliveryAddress: deliveryRequests.deliveryAddress,
      deliveryPlaceId: deliveryRequests.deliveryPlaceId, deliveryLat: deliveryRequests.deliveryLat, deliveryLng: deliveryRequests.deliveryLng,
      boxes: deliveryRequests.boxes,
      scheduledAt: deliveryRequests.scheduledAt,
      deliveredAt: deliveryRequests.deliveredAt,
      notes: deliveryRequests.notes,
      status: deliveryRequests.status,
      createdAt: deliveryRequests.createdAt,
    })
    .from(deliveryRequests)
    .where(scope)
    .orderBy(desc(deliveryRequests.createdAt), desc(deliveryRequests.id))
    .limit(pageSize).offset((page - 1) * pageSize);
  return Response.json({ username: session.username, guias: rows, summary,
    pagination: { page, pageSize, total: summary.total, totalPages },
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const session = await getClientSession(request);
  if (!session)
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    const { id, boxes } = (await request.json()) as {
      id?: number;
      boxes?: number;
    };
    if (!id) return Response.json({ error: "Guía inválida" }, { status: 400 });
    const db = getDb();
    const [current] = await db
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.id, id))
      .limit(1);
    if (!current || current.company !== session.company)
      return Response.json({ error: "Guía no encontrada" }, { status: 404 });
    if (boxes !== undefined) {
      if (current.boxes !== 0)
        return Response.json(
          { error: "La cantidad de cajas ya fue confirmada" },
          { status: 409 },
        );
      if (!Number.isInteger(boxes) || boxes < 1)
        return Response.json(
          { error: "Ingresa una cantidad de cajas válida" },
          { status: 400 },
        );
      const [guide] = await db
        .update(deliveryRequests)
        .set({ boxes, updatedAt: new Date() })
        .where(eq(deliveryRequests.id, id))
        .returning();
      let sheetSync: "synced" | SheetSyncOutcome = "synced";
      if (guide?.guideCode) {
        const sheetOperation = createSheetOperationV1({
          operationType: "update",
          codigoGuia: guide.guideCode,
          changes: { cajasSolicitadas: boxes },
        });
        sheetSync = await queueSheetOperation({
          id: guide.id,
          operation: sheetOperation,
          });
      }
      return Response.json({ ok: true, sheetSync, boxes: guide.boxes });
    }
    const noCancelables = [
      "Entregada",
      "Entrega parcial",
      "No entregada",
      "No receptada",
      "Sin disponibilidad",
      "Rechazada",
      "Cancelada",
      "Cancelación solicitada",
    ];
    if (noCancelables.includes(current.status))
      return Response.json(
        { error: "Esta guía ya no puede cancelarse desde el portal" },
        { status: 409 },
      );
    const status =
      current.status === "Solicitada" ? "Cancelada" : "Cancelación solicitada";
    const [guide] = await db
      .update(deliveryRequests)
      .set({ status, updatedAt: new Date() })
      .where(eq(deliveryRequests.id, id))
      .returning();
    let sheetSync: "synced" | SheetSyncOutcome = "synced";
    if (guide?.guideCode) {
      const sheetOperation = createSheetOperationV1({
        operationType: "update",
        codigoGuia: guide.guideCode,
        changes: { estado: guide.status },
      });
      sheetSync = await queueSheetOperation({
        id: guide.id,
        operation: sheetOperation,
        });
    }
    return Response.json({ ok: true, sheetSync, status });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No se pudo solicitar la cancelación",
      },
      { status: 500 },
    );
  }
}
