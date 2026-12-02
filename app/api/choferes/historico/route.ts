import { and, desc, gte, lt } from "drizzle-orm";
import { getDb } from "../../../../db";
import { deliveryRequests } from "../../../../db/schema";
import { isAdmin } from "../../../../lib/admin-auth";
import { isDriver } from "../../../../lib/driver-auth";
import { normalizeDeliveryStatus } from "../../../../lib/delivery-statuses";

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

// Read-only history, using the existing access checks and stored guide data.
export async function GET(request: Request) {
  if (!(await isAdmin(request)) && !(await isDriver(request))) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const desde = params.get("desde") ?? "", hasta = params.get("hasta") ?? "";
  if (!validDate(desde) || !validDate(hasta) || desde > hasta) {
    return Response.json({ error: "Selecciona un rango de fechas válido." }, { status: 400 });
  }
  const end = new Date(`${hasta}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  try {
    const guias = await getDb().select({
      id: deliveryRequests.id, guideCode: deliveryRequests.guideCode,
      company: deliveryRequests.company, deliveryPoint: deliveryRequests.deliveryPoint, guideType: deliveryRequests.guideType, returnReason: deliveryRequests.returnReason, returnDestination: deliveryRequests.returnDestination, returnAddress: deliveryRequests.returnAddress,
      deliveryAddress: deliveryRequests.deliveryAddress,
      deliveryPlaceId: deliveryRequests.deliveryPlaceId, deliveryLat: deliveryRequests.deliveryLat, deliveryLng: deliveryRequests.deliveryLng, boxes: deliveryRequests.boxes,
      scheduledAt: deliveryRequests.scheduledAt, notes: deliveryRequests.notes,
      status: deliveryRequests.status,
    }).from(deliveryRequests).where(and(
      gte(deliveryRequests.scheduledAt, desde),
      lt(deliveryRequests.scheduledAt, end.toISOString().slice(0, 10)),
    )).orderBy(desc(deliveryRequests.scheduledAt), desc(deliveryRequests.id));
    return Response.json({ guias: guias.map(g => ({ ...g, status: normalizeDeliveryStatus(g.status) })) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "No se pudo cargar el histórico" }, { status: 500 });
  }
}
