import { eq } from "drizzle-orm";
import { getDb } from "../../../db";
import { deliveryRequests } from "../../../db/schema";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token")?.trim();
  if (!token || token.length < 20) return Response.json({ error: "Enlace de seguimiento inválido" }, { status: 400 });
  const [guia] = await getDb().select({ guideCode: deliveryRequests.guideCode, company: deliveryRequests.company, deliveryPoint: deliveryRequests.deliveryPoint, guideType: deliveryRequests.guideType, returnReason: deliveryRequests.returnReason, returnDestination: deliveryRequests.returnDestination, returnAddress: deliveryRequests.returnAddress, deliveryAddress: deliveryRequests.deliveryAddress, boxes: deliveryRequests.boxes, scheduledAt: deliveryRequests.scheduledAt, deliveredAt: deliveryRequests.deliveredAt, notes: deliveryRequests.notes, status: deliveryRequests.status, updatedAt: deliveryRequests.updatedAt }).from(deliveryRequests).where(eq(deliveryRequests.trackingToken, token)).limit(1);
  if (!guia) return Response.json({ error: "Guía no encontrada" }, { status: 404 });
  return Response.json({ guia });
}
