import { and, eq, notInArray } from 'drizzle-orm';
import { getDb } from '../../../../db';
import { deliveryRequests } from '../../../../db/schema';
import { isAdmin } from '../../../../lib/admin-auth';
import { isDriver } from '../../../../lib/driver-auth';
import { getClientSession } from '../../../../lib/client-auth';
import { buildGuideAlerts, type AlertScope } from '../../../../lib/guide-alerts';
export async function GET(request: Request) {
 const scope = new URL(request.url).searchParams.get('scope') as AlertScope;
 if (!['admin','client','driver'].includes(scope)) return Response.json({ error: 'Panel inválido' }, { status: 400 });
 const session = scope === 'client' ? await getClientSession(request) : null;
 if ((scope === 'admin' && !(await isAdmin(request))) || (scope === 'driver' && !(await isDriver(request))) || (scope === 'client' && !session)) return Response.json({ error: 'Acceso no autorizado' }, { status: 401 });
 try {
  const open = notInArray(deliveryRequests.status, ['Entregada','Cancelada','Rechazada','Eliminada','Sin disponibilidad']);
  const rows = await getDb().select({ id: deliveryRequests.id, guideCode: deliveryRequests.guideCode, company: deliveryRequests.company, deliveryPoint: deliveryRequests.deliveryPoint, scheduledAt: deliveryRequests.scheduledAt, status: deliveryRequests.status, trackingToken: deliveryRequests.trackingToken }).from(deliveryRequests).where(scope === 'client' ? and(open, eq(deliveryRequests.company, session!.company)) : open);
  const now = Date.now();
  return Response.json({ alerts: buildGuideAlerts(rows, now, scope), checkedAt: now }, { headers: { 'Cache-Control': 'private, no-store' } });
 } catch {
  return Response.json({ error: 'No se pudieron revisar las guías rezagadas' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
 }
}
