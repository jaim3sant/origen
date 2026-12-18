import {getDriverSession} from '../../../../lib/driver-auth';
import {agendaRange} from '../../../../lib/guide-list-query';
import {routingState,routingGuides} from '../../../../lib/routing';
export async function GET(r:Request){
 const driver=await getDriverSession(r),headers={'Cache-Control':'private, no-store'};
 if(!driver)return Response.json({error:'Acceso no autorizado'},{status:401,headers});
 try{
  const range=agendaRange(new URL(r.url).searchParams);
  const [state,guides]=await Promise.all([routingState(),routingGuides(range.desde,range.end)]);
  const byId=new Map(guides.map(g=>[g.id,g]));
  const routes=state.data.routes.filter(route=>route.driverId===driver.id).flatMap(route=>{
   const days=new Map<string,any[]>();
   for(const stop of route.stops){const guide=byId.get(stop.id);if(!guide||['Cancelada','Rechazada','Eliminada','Sin disponibilidad'].includes(guide.status))continue;
    const date=guide.scheduled_at.slice(0,10),stops=days.get(date)??[];
    stops.push({...stop,originalScheduledAt:stop.scheduledAt,scheduledAt:guide.scheduled_at,boxes:guide.boxes,guide});days.set(date,stops);
   }
   return [...days].map(([date,stops])=>({...route,id:`${route.id}:${date}`,date,driverVersion:undefined,stops:stops.sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)||a.id-b.id)}));
  }).sort((a,b)=>a.date.localeCompare(b.date)||a.stops[0].scheduledAt.localeCompare(b.stops[0].scheduledAt));
  return Response.json({legacy:driver.legacy,routes},{headers});
 }catch{return Response.json({error:'No se pudieron cargar tus rutas.'},{status:400,headers})}
}
