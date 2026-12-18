export type AlertScope = 'admin' | 'client' | 'driver';
export type AlertGuide = { id: number; guideCode: string | null; company?: string; deliveryPoint: string; scheduledAt: string | null; status: string; trackingToken?: string | null };
const closed = new Set(['Entregada', 'Cancelada', 'Rechazada', 'Eliminada', 'Sin disponibilidad']);
const driverStatuses = new Set(['Solicitada', 'Confirmada', 'Asignada', 'Retirada', 'Carga retirada', 'En ruta', 'Entrega parcial', 'No entregada', 'No receptada']);
export function scheduledDeadline(value: string | null) {
 if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
 const [date, time] = value.split('T');
 const day = new Date(`${date}T00:00:00Z`);
 if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== date) return null;
 if (Number(time.slice(0,2)) > 23 || Number(time.slice(3)) > 59) return null;
 // Exact scheduled time in Ecuador, independent of the browser timezone.
 const deadline = Date.parse(`${date}T${time}:00-05:00`);
 return Number.isFinite(deadline) ? deadline : null;
}
export function guideAlert(g: AlertGuide, now: number, scope: AlertScope) {
 if (closed.has(g.status) || (scope === 'driver' && !driverStatuses.has(g.status))) return null;
 const deadline = scheduledDeadline(g.scheduledAt);
 if (deadline === null) return scope === 'admin' ? { kind: 'missing' as const, overdueMs: 0, deadline: null } : null;
 return now >= deadline ? { kind: 'overdue' as const, overdueMs: now - deadline, deadline } : null;
}
export function elapsedLabel(ms: number) {
 const minutes = Math.floor(ms / 60000);
 if (minutes < 1) return 'Horario vencido';
 if (minutes < 60) return `${minutes} min de atraso`;
 const hours = Math.floor(minutes / 60);
 if (hours < 24) return `${hours} ${hours === 1 ? 'hora' : 'horas'} de atraso`;
 const days = Math.floor(hours / 24);
 return `${days} ${days === 1 ? 'día' : 'días'} de atraso`;
}
export function buildGuideAlerts(guides: AlertGuide[], now: number, scope: AlertScope) {
 return guides.flatMap(g => { const alert = guideAlert(g, now, scope); return alert ? [{ ...g, ...alert }] : []; })
 .sort((a,b) => a.kind !== b.kind ? (a.kind === 'overdue' ? -1 : 1) : b.overdueMs - a.overdueMs || a.id - b.id);
}
