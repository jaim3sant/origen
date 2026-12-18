import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { deliveryRequests } from "../../../db/schema";
import { isAdmin } from "../../../lib/admin-auth";
import { assertAssignedDriver, RoutingError } from "../../../lib/routing";
import { getDriverSession, isDriver } from "../../../lib/driver-auth";
import { normalizeDeliveryStatus } from "../../../lib/delivery-statuses";
import { queueSheetOperation, syncQueuedSheetGuideAfterResponse, type SheetSyncOutcome } from "../../../lib/sheet-sync-state";
import {
  createSheetOperationV1,
  type CanonicalSheetChanges,
} from "../../../lib/google-sheets-sync";

import { agendaRange } from "../../../lib/guide-list-query";
import { ProofError, readDeliveryForm, saveDeliveryWithProof } from "../../../lib/delivery-proof";
import { notifyClientStatusChange } from "../../../lib/guide-emails";

export async function GET(request: Request) {
  if (!(await isAdmin(request)) && !(await isDriver(request)))
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  let range;
  try { range = agendaRange(new URL(request.url).searchParams); }
  catch { return Response.json({ error: "Selecciona un rango de agenda válido de hasta 31 días." }, { status:400 }); }
  try {
    const guias = await getDb()
      .select()
      .from(deliveryRequests)
      .where(and(gte(deliveryRequests.scheduledAt, range.desde), lt(deliveryRequests.scheduledAt, range.end)))
      .orderBy(asc(deliveryRequests.scheduledAt), asc(deliveryRequests.id));
    return Response.json({
      guias: guias.map((g) => ({
        ...g,
        status: normalizeDeliveryStatus(g.status),
      })),
      range: { desde:range.desde, hasta:range.hasta },
    }, { headers:{ "Cache-Control":"private, no-store" } });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No se pudo cargar la agenda",
      },
      { status: 500 },
    );
  }
}

const transitions: Record<string, string> = {
  Solicitada: "Confirmada",
  Confirmada: "Retirada",
  Retirada: "En ruta",
  "En ruta": "Entregada",
};
export async function PATCH(request: Request) {
  if (!(await isDriver(request)))
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    let photos: FormDataEntryValue[] = [];
    let body: {
      id?: number;
      nextStatus?: string;
      reason?: string;
    };
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await readDeliveryForm(request);
      body = { id: Number(form.get("id")), nextStatus: String(form.get("nextStatus") ?? ""), reason: String(form.get("reason") ?? "") };
      photos = form.getAll("photo");
    } else body = await request.json();
    if (!body.id || !body.nextStatus)
      return Response.json(
        { error: "Actualización inválida" },
        { status: 400 },
      );
    const db = getDb(),
      [current] = await db
        .select()
        .from(deliveryRequests)
        .where(eq(deliveryRequests.id, body.id))
        .limit(1);
    if (!current)
      return Response.json({ error: "Guía no encontrada" }, { status: 404 });
    const driver = await getDriverSession(request);
    const routingRevision = await assertAssignedDriver(current.id, driver!.id);
    const currentStatus = normalizeDeliveryStatus(current.status),
      isException = ["Entrega parcial", "No entregada", "No receptada"].includes(
        body.nextStatus,
      );
    if (
      (!isException && transitions[currentStatus] !== body.nextStatus) ||
      (isException &&
        !["Confirmada", "Retirada", "En ruta"].includes(currentStatus))
    )
      return Response.json(
        { error: "Este cambio de estado no está permitido" },
        { status: 409 },
      );
    if (
      current.boxes === 0 &&
      ["Retirada", "En ruta"].includes(body.nextStatus)
    )
      return Response.json(
        {
          error:
            "Cantidad de cajas pendiente. El cliente debe confirmar la cantidad antes de retirar esta guía.",
        },
        { status: 409 },
      );
    if (isException && !body.reason?.trim())
      return Response.json(
        { error: "Escribe el motivo de la novedad" },
        { status: 400 },
      );
    const notes = isException
      ? `${current.notes}${current.notes ? "\n" : ""}Novedad del chofer: ${body.reason!.trim()}`
      : current.notes;
    let deliveredAt =
      body.nextStatus === "Entregada" && currentStatus !== "Entregada"
        ? new Date()
        : current.deliveredAt;
    let guide;
    if (body.nextStatus === "Entregada") {
      deliveredAt = await saveDeliveryWithProof(current, photos, notes, routingRevision);
      [guide] = await db.select().from(deliveryRequests).where(eq(deliveryRequests.id, current.id)).limit(1);
    } else [guide] = await db
      .update(deliveryRequests)
      .set({
        status: body.nextStatus,
        notes,
        deliveredAt,
        updatedAt: new Date(),
      })
      .where(and(eq(deliveryRequests.id, body.id), eq(deliveryRequests.status, current.status), eq(deliveryRequests.updatedAt, current.updatedAt), sql`COALESCE((SELECT revision FROM routing_state WHERE id=1), 'initial') = ${routingRevision}`))
      .returning();
    if (!guide)
      return Response.json(
        { error: "La guía cambió mientras la actualizabas. Recarga para ver su estado actual." },
        { status: 409 },
      );
    let sheetSync: "synced" | SheetSyncOutcome = "synced";
    if (guide.guideCode) {
      const changes: CanonicalSheetChanges = { estado: guide.status };
      if (guide.scheduledAt) changes.fechaProgramada = guide.scheduledAt;
      if (body.nextStatus === "Entregada" && deliveredAt) {
        changes.fechaEntregaReal = deliveredAt.toISOString();
        if (guide.scheduledAt) changes.fechaProgramada = guide.scheduledAt;
      }
      if (notes !== current.notes) changes.notas = notes;
      const sheetOperation = createSheetOperationV1({
        operationType: "update",
        codigoGuia: guide.guideCode,
        changes,
      });
      try {
        if (body.nextStatus === "Entregada") {
          // The delivery, proof and normal Sheets operation already committed atomically.
          syncQueuedSheetGuideAfterResponse(guide.id);
          sheetSync = "queued";
        } else {
          sheetSync = await queueSheetOperation({ id: guide.id, operation: sheetOperation });
        }
      } catch { sheetSync = "pending"; }
    }
    // "Confirmar guía" del chofer avisa al cliente por correo (una sola vez por guía).
    notifyClientStatusChange(guide, current.status, new URL(request.url).origin);
    return Response.json({
      ok: true,
      sheetSync,
      status: guide.status,
      notes: guide.notes,
    });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No se pudo actualizar la guía",
      },
      { status: error instanceof ProofError || error instanceof RoutingError ? error.status : 500 },
    );
  }
}
