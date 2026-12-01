"use client";
import { useEffect, useRef, useState } from 'react';
import { elapsedLabel, type AlertGuide, type AlertScope } from '../../lib/guide-alerts';
import { startVisiblePolling } from '../../lib/visible-polling';
type Row = AlertGuide & { kind: 'overdue' | 'missing'; overdueMs: number };
export default function GuideAlerts({ scope, revision = '' }: { scope: AlertScope; revision?: string }) {
 const [rows,setRows] = useState<Row[]>([]), [expanded,setExpanded] = useState(false), [failed,setFailed] = useState(false);
 const poller = useRef<ReturnType<typeof startVisiblePolling> | null>(null);
 const previousRevision = useRef(revision);
 useEffect(() => {
  let active = true;
  const controller = new AbortController();
  async function refresh() {
   if (document.visibilityState === 'hidden') return;
   try {
    const r = await fetch(`/api/guias/alerts?scope=${scope}`, { cache: 'no-store', signal: controller.signal });
    if (r.status === 401) { if (active) { setRows([]); setFailed(false); } return; }
    if (!r.ok) throw new Error('alerts');
    const data = await r.json();
    if (active) { setRows(data.alerts); setFailed(false); }
   } catch (error) { if (active) setFailed(true); throw error; }
  }
  const polling = startVisiblePolling(refresh);
  poller.current = polling;
  return () => { active = false; polling.stop(); controller.abort(); poller.current = null; };
 }, [scope]);
 useEffect(() => {
  if (previousRevision.current !== revision) { previousRevision.current = revision; void poller.current?.refresh(); }
 }, [revision]);
 if (failed) return <section className="guide-alerts guide-alerts-unavailable" role="status">No se pudieron actualizar las alertas de guías. {rows.length > 0 ? 'La revisión anterior puede estar desactualizada. ' : ''}Recarga para volver a revisarlas.</section>;
 if (!rows.length) return null;
 const overdue = rows.filter(r => r.kind === 'overdue').length, missing = rows.length-overdue;
 return <section className="guide-alerts" aria-label="Alertas de guías" aria-live="polite">
  <div className="guide-alerts-heading"><div><strong>⚠ {overdue ? `${overdue} ${overdue === 1 ? 'guía rezagada' : 'guías rezagadas'}` : 'Guías sin fecha programada'}</strong><p>{overdue ? 'El horario de entrega terminó y estas guías siguen pendientes.' : 'Programa estas guías para que ninguna quede sin seguimiento.'}{overdue > 0 && missing > 0 ? ` Además, ${missing} sin fecha programada.` : ''}</p></div><button type="button" aria-expanded={expanded} aria-controls={`alerts-${scope}`} onClick={()=>setExpanded(!expanded)}>{expanded ? 'Ocultar guías' : 'Ver guías'}</button></div>
  {expanded && <div id={`alerts-${scope}`} className="guide-alerts-list">{rows.map(g=><article key={g.id}><div><strong>{g.guideCode ?? `Guía ${g.id}`}</strong><span className="guide-alerts-age">{g.kind === 'missing' ? 'Sin fecha programada' : elapsedLabel(g.overdueMs)}</span></div><p>{scope !== 'client' && g.company ? `${g.company} · ` : ''}{g.deliveryPoint}</p><small>{g.status}{g.scheduledAt ? ` · Programada: ${g.scheduledAt.replace('T',' ')}` : ''}</small>{g.trackingToken && <a href={`/seguimiento?token=${encodeURIComponent(g.trackingToken)}`}>Ver detalle de la guía →</a>}</article>)}</div>}
 </section>;
}
