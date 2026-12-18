import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { deliveryRequests } from "../../../db/schema";
import { isAdmin } from "../../../lib/admin-auth";
import { getClientSession } from "../../../lib/client-auth";
import { createGuides, GuideInput } from "../../../lib/create-guides";
import {
  normalizeDeliveryStatus,
  operationalStatuses,
  unavailableFromStatuses,
} from "../../../lib/delivery-statuses";
import { queueSheetOperation, type SheetSyncOutcome } from "../../../lib/sheet-sync-state";
import { SERVICE_TYPES } from "../../../lib/guide-input";
import { isGuideType, normalizeGuideType, normalizeReturnDetails } from "../../../lib/guide-types";
import { parseDeliveryLocation, type DeliveryLocation } from "../../../lib/delivery-location";
import {
  createSheetOperationV1,
  sheetsGuideTypeEnabled,
  type CanonicalSheetChanges,
} from "../../../lib/google-sheets-sync";
import { guideListQuery, nextGuideDate } from "../../../lib/guide-list-query";
import { syncCreatedGuides } from "../../../lib/background";
import { notifyClientStatusChange, UNAVAILABLE_STATUS } from "../../../lib/guide-emails";
const statuses: readonly string[] = operationalStatuses;
export async function GET(request: Request) {
  if (!(await isAdmin(request)))
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  let query;
  try { query = guideListQuery(new URL(request.url).searchParams); }
  catch { return Response.json({ error: "Revisa la página y los filtros de fechas." }, { status:400 }); }
  try {
    const { pageSize, search, company, status, desde, hasta } = query;
    const base = and(
      search ? sql`instr(lower(${deliveryRequests.guideCode}), lower(${search})) > 0` : undefined,
      company ? eq(deliveryRequests.company, company) : undefined,
      desde ? gte(deliveryRequests.scheduledAt, desde) : undefined,
      hasta ? lt(deliveryRequests.scheduledAt, nextGuideDate(hasta)) : undefined,
    );
    const groups = await getDb().select({ status:deliveryRequests.status, count:sql<number>`count(*)`, boxes:sql<number>`coalesce(sum(${deliveryRequests.boxes}),0)` }).from(deliveryRequests).where(base).groupBy(deliveryRequests.status);
    const counts: Record<string, number> = {};
    let allCount = 0, activeBoxes = 0;
    for (const group of groups) {
      const normalized = normalizeDeliveryStatus(group.status);
      counts[normalized] = (counts[normalized] ?? 0) + Number(group.count);
      allCount += Number(group.count);
      if (!["Cancelada", "Cancelación solicitada", "Eliminada", "Sin disponibilidad"].includes(normalized)) activeBoxes += Number(group.boxes);
    }
    const total = status === "Todos" ? allCount : (counts[status] ?? 0);
    const totalPages = Math.max(1, Math.ceil(total/pageSize));
    const page = Math.min(query.page, totalPages);
    const normalizedStatus = sql`case ${deliveryRequests.status} when 'Asignada' then 'Confirmada' when 'Carga retirada' then 'Retirada' when 'Rechazada' then 'Cancelada' else ${deliveryRequests.status} end`;
    const rows = await getDb().select().from(deliveryRequests)
      .where(and(base, status === "Todos" ? undefined : sql`${normalizedStatus} = ${status}`))
      // Con un estado elegido la lista sigue la fecha programada que muestra cada fila.
      .orderBy(...(status === "Todos" ? [] : [desc(deliveryRequests.scheduledAt)]), desc(deliveryRequests.createdAt), desc(deliveryRequests.id)).limit(pageSize).offset((page-1)*pageSize);
    return Response.json({
      guias: rows.map(g => ({ ...g, status:normalizeDeliveryStatus(g.status) })),
      pagination:{ page, pageSize, total, totalPages },
      summary:{ total:allCount, activeBoxes, counts },
    }, { headers:{ "Cache-Control":"private, no-store" } });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No se pudieron cargar las guías",
      },
      { status: 500 },
    );
  }
}
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      company?: string;
      requestId?: string;
      pedidos?: GuideInput[];
    };
    // The client form omits company and uses its authenticated session.
    // Admin creation explicitly supplies company, even with both cookies present.
    const admin = (await isAdmin(request)) && body.company !== undefined;
    const session = admin ? null : await getClientSession(request);
    if (!admin && !session)
      return Response.json(
        { error: "Inicia sesión para crear una solicitud" },
        { status: 401 },
      );
    const company = admin ? body.company?.trim() : session!.company.trim();
    const guias = await createGuides({
      company: company ?? "",
      pedidos: body.pedidos ?? [],
      source: admin ? "Administración Origen" : "Cliente",
      origin: new URL(request.url).origin,
      registerCompany: !admin,
      requestId: body.requestId,
    });
    syncCreatedGuides(guias);
    return Response.json({ guias }, { status: 201 });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No se pudo guardar la solicitud",
      },
      { status: 500 },
    );
  }
}
export async function PATCH(request: Request) {
  if (!(await isAdmin(request)))
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    const body = (await request.json()) as {
      id?: number;
      status?: string;
      company?: string;
      deliveryPoint?: string;
      deliveryAddress?: string;
      deliveryLocation?: DeliveryLocation | null;
      boxes?: number;
      boxesDelivered?: number | null;
      scheduledAt?: string;
      deliveredAt?: string | null;
      notes?: string;
      serviceType?: string;
      guideType?: string;
      returnReason?: string | null;
      returnDestination?: string | null;
      returnAddress?: string;
    };
    if (body.guideType !== undefined) body.guideType = normalizeGuideType(body.guideType);
    const editableFields = [
      "status",
      "company",
      "deliveryPoint",
      "deliveryAddress",
      "deliveryLocation",
      "boxes",
      "boxesDelivered",
      "scheduledAt",
      "deliveredAt",
      "notes",
      "serviceType",
      "guideType",
      "returnReason",
      "returnDestination",
      "returnAddress",
    ] as const;
    const hasChanges = editableFields.some(
      (field) => body[field] !== undefined,
    );
    let location: DeliveryLocation | null = null;
    try { location = parseDeliveryLocation(body.deliveryLocation); }
    catch { return Response.json({ error: "Actualización inválida" }, { status: 400 }); }
    const validDateTime = (value: string) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value);
    if (
      !body.id ||
      !hasChanges ||
      (body.status !== undefined && !statuses.includes(body.status)) ||
      (body.company !== undefined &&
        (!body.company.trim() || body.company.trim().length > 120)) ||
      (body.deliveryPoint !== undefined &&
        (!body.deliveryPoint.trim() ||
          body.deliveryPoint.trim().length > 180)) ||
      (body.deliveryAddress !== undefined &&
        (!body.deliveryAddress.trim() ||
          body.deliveryAddress.trim().length > 300)) ||
      (body.boxes !== undefined &&
        (!Number.isInteger(body.boxes) || body.boxes < 1)) ||
      (body.boxesDelivered !== undefined &&
        body.boxesDelivered !== null &&
        (!Number.isInteger(body.boxesDelivered) || body.boxesDelivered < 0)) ||
      (body.scheduledAt !== undefined && !validDateTime(body.scheduledAt)) ||
      (body.deliveredAt !== undefined &&
        body.deliveredAt !== null &&
        body.deliveredAt !== "" &&
        !validDateTime(body.deliveredAt)) ||
      (body.notes !== undefined && body.notes.length > 500) ||
      (body.serviceType !== undefined &&
        !SERVICE_TYPES.includes(
          body.serviceType as (typeof SERVICE_TYPES)[number],
        )) ||
      (body.guideType !== undefined && !isGuideType(body.guideType))
    )
      return Response.json(
        { error: "Actualización inválida" },
        { status: 400 },
      );
    const db = getDb();
    const [current] = await db
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.id, body.id))
      .limit(1);
    if (!current)
      return Response.json({ error: "Guía no encontrada" }, { status: 404 });
    if (
      current.boxes === 0 &&
      body.status !== undefined &&
      ["Retirada", "En ruta"].includes(body.status)
    )
      return Response.json(
        {
          error:
            "Cantidad de cajas pendiente. El cliente debe confirmar la cantidad antes de retirar esta guía.",
        },
        { status: 409 },
      );
    const markingUnavailable =
      body.status === UNAVAILABLE_STATUS &&
      normalizeDeliveryStatus(current.status) !== UNAVAILABLE_STATUS;
    if (
      markingUnavailable &&
      !(unavailableFromStatuses as readonly string[]).includes(normalizeDeliveryStatus(current.status))
    )
      return Response.json(
        { error: "Solo una guía Solicitada o Confirmada puede marcarse sin disponibilidad." },
        { status: 409 },
      );
    const now = new Date();
    const nextStatus = body.status ?? current.status;
    const explicitDeliveredAt =
      body.deliveredAt === undefined
        ? undefined
        : body.deliveredAt === null || body.deliveredAt === ""
          ? null
          : new Date(`${body.deliveredAt}:00-05:00`);
    const deliveredAt =
      explicitDeliveredAt !== undefined
        ? explicitDeliveredAt
        : nextStatus === "Entregada" && current.status !== "Entregada"
          ? now
          : current.deliveredAt;
    const changes: Partial<typeof deliveryRequests.$inferInsert> = {
      updatedAt: now,
    };
    if (body.status !== undefined) changes.status = nextStatus;
    if (body.company !== undefined) changes.company = body.company.trim();
    if (body.deliveryPoint !== undefined)
      changes.deliveryPoint = body.deliveryPoint.trim();
    if (body.deliveryAddress !== undefined)
      changes.deliveryAddress = body.deliveryAddress.trim();
    // Cambiar la dirección sin elegir un lugar nuevo descarta el punto anterior del mapa.
    if (
      body.deliveryLocation !== undefined ||
      (changes.deliveryAddress !== undefined && changes.deliveryAddress !== current.deliveryAddress)
    ) {
      changes.deliveryPlaceId = location?.placeId ?? null;
      changes.deliveryLat = location?.lat ?? null;
      changes.deliveryLng = location?.lng ?? null;
    }
    if (body.boxes !== undefined) changes.boxes = body.boxes;
    if (body.boxesDelivered !== undefined)
      changes.boxesDelivered = body.boxesDelivered;
    if (body.scheduledAt !== undefined) changes.scheduledAt = body.scheduledAt;
    if (body.notes !== undefined) changes.notes = body.notes.trim();
    if (body.serviceType !== undefined) changes.serviceType = body.serviceType;
    if (body.guideType !== undefined) changes.guideType = body.guideType;
    const touchesReturn = ["guideType", "returnReason", "returnDestination", "returnAddress"].some(
      (field) => body[field as keyof typeof body] !== undefined,
    );
    if (touchesReturn) {
      try {
        Object.assign(changes, normalizeReturnDetails(body.guideType ?? current.guideType, {
          reason: body.returnReason !== undefined ? body.returnReason : current.returnReason,
          destination: body.returnDestination !== undefined ? body.returnDestination : current.returnDestination ?? undefined,
          address: body.returnAddress !== undefined ? body.returnAddress : current.returnAddress,
        }));
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : "Datos de devolución inválidos" }, { status: 400 });
      }
    }
    if (
      body.deliveredAt !== undefined ||
      (nextStatus === "Entregada" && current.status !== "Entregada")
    )
      changes.deliveredAt = deliveredAt;
    const [guide] = await db
      .update(deliveryRequests)
      .set(changes)
      .where(eq(deliveryRequests.id, body.id))
      .returning();
    let sheetSync: "synced" | SheetSyncOutcome = "synced";
    if (guide?.guideCode) {
      const sheetChanges: CanonicalSheetChanges = {};
      if (body.company !== undefined && guide.company !== current.company)
        sheetChanges.empresa = guide.company;
      if (
        body.deliveryPoint !== undefined &&
        guide.deliveryPoint !== current.deliveryPoint
      )
        sheetChanges.puntoEntrega = guide.deliveryPoint;
      if (body.boxes !== undefined && guide.boxes !== current.boxes)
        sheetChanges.cajasSolicitadas = guide.boxes;
      if (
        body.boxesDelivered !== undefined &&
        guide.boxesDelivered !== current.boxesDelivered
      )
        sheetChanges.cajasEntregadas = guide.boxesDelivered;
      if (guide.notes !== current.notes)
        sheetChanges.notas = guide.notes;
      if (
        body.serviceType !== undefined &&
        guide.serviceType !== current.serviceType &&
        guide.serviceType
      )
        sheetChanges.tipoServicio = guide.serviceType;
      if (
        sheetsGuideTypeEnabled() &&
        (guide.guideType !== current.guideType ||
          guide.returnReason !== current.returnReason ||
          guide.returnDestination !== current.returnDestination)
      ) {
        sheetChanges.tipoGuia = guide.guideType;
        sheetChanges.motivoDevolucion = guide.returnReason ?? "";
        sheetChanges.destinoDevolucion = guide.returnDestination ?? "";
      }
      if (body.status !== undefined && nextStatus !== current.status) {
        sheetChanges.estado = nextStatus;
        if (guide.scheduledAt) sheetChanges.fechaProgramada = guide.scheduledAt;
      }
      if (
        body.scheduledAt !== undefined &&
        body.scheduledAt !== current.scheduledAt
      )
        sheetChanges.fechaProgramada = body.scheduledAt;
      if (
        body.deliveredAt !== undefined &&
        deliveredAt?.getTime() !== current.deliveredAt?.getTime()
      ) {
        sheetChanges.fechaEntregaReal = deliveredAt?.toISOString() ?? null;
      } else if (
        body.status !== undefined &&
        nextStatus === "Entregada" &&
        deliveredAt
      ) {
        sheetChanges.fechaEntregaReal = deliveredAt.toISOString();
      }
      if (Object.keys(sheetChanges).length > 0) {
        const sheetOperation = createSheetOperationV1({
          operationType: "update",
          codigoGuia: guide.guideCode,
          changes: sheetChanges,
        });
        sheetSync = await queueSheetOperation({
          id: guide.id,
          operation: sheetOperation,
        });
      }
    }
    if (guide && body.status !== undefined)
      notifyClientStatusChange(guide, current.status, new URL(request.url).origin);
    return Response.json({
      ok: true,
      sheetSync,
      guia: { ...guide, status: normalizeDeliveryStatus(guide.status) },
    });
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "No se pudo actualizar",
      },
      { status: 500 },
    );
  }
}
