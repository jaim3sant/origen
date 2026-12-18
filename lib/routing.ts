import { getRawDb } from '../db';
import { defaultProfile, zones, type RoutingData, type DriverProfile, type PlannedRoute, type RoutingGuide, type RoutingDriver, pendingStatuses } from './route-planner';
export class RoutingError extends Error {constructor(message:string,public status=400){super(message)}}
export async function routingState():Promise<{revision:string;data:RoutingData}>{const row=await getRawDb().prepare('SELECT revision,data FROM routing_state WHERE id=1').first<{revision:string;data:string}>();return {revision:row?.revision??'initial',data:row?JSON.parse(row.data) as RoutingData:{profiles:[],routes:[]} as RoutingData};}
export async function routingDrivers():Promise<RoutingDriver[]>{return (await getRawDb().prepare("SELECT id,name,status,session_revision FROM driver_accounts WHERE status!='deleted' ORDER BY name,id").all<RoutingDriver>()).results;}
export async function routingGuides(from:string,end:string):Promise<RoutingGuide[]>{return (await getRawDb().prepare('SELECT id,guide_code,company,delivery_point,delivery_address,boxes,scheduled_at,status,updated_at FROM delivery_requests WHERE scheduled_at>=? AND scheduled_at<? ORDER BY scheduled_at,id').bind(from,end).all<RoutingGuide>()).results;}
export async function routingAssignedGuides(routes:PlannedRoute[]):Promise<RoutingGuide[]>{
 const ids=routes.flatMap(r=>r.stops.map(s=>s.id));if(!ids.length)return [];
 return (await getRawDb().prepare('SELECT id,guide_code,company,delivery_point,delivery_address,boxes,scheduled_at,status,updated_at FROM delivery_requests WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<RoutingGuide>()).results;
}
export function validateProfile(value:DriverProfile):DriverProfile{
 if(!value||!Number.isInteger(value.id)||typeof value.vehicle!=='string'||value.vehicle.length>80||!Number.isInteger(value.maxBoxes)||value.maxBoxes<0||value.maxBoxes>10000||!Number.isInteger(value.maxStops)||value.maxStops<1||value.maxStops>200||!Array.isArray(value.zones)||value.zones.some(z=>!zones.includes(z as any)||z==='Por ubicar')||!Array.isArray(value.days)||value.days.some(n=>!Number.isInteger(n)||n<0||n>6))throw new RoutingError('Revisa vehículo, límites, zonas y días disponibles.');
 return {...value,vehicle:value.vehicle.trim()};
}
export async function saveRouting(revision:string,data:RoutingData,checks:PlannedRoute[]=[],releaseIds:number[]=[],observed:RoutingGuide[]=[]){
 const raw=getRawDb(),next=crypto.randomUUID();
 // CAS and guide/account snapshots are checked in the same SQL statement.
 const conditions=`AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM driver_accounts d WHERE d.id=json_extract(j.value,'$.driverId') AND d.status='active' AND d.session_revision=json_extract(j.value,'$.driverVersion')))
 AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM delivery_requests g WHERE g.id=json_extract(j.value,'$.id') AND g.updated_at=json_extract(j.value,'$.version') AND g.scheduled_at=json_extract(j.value,'$.scheduledAt') AND g.status IN ('Solicitada','Confirmada','Asignada')))
 AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM delivery_requests g WHERE g.id=json_extract(j.value,'$.id') AND g.updated_at=json_extract(j.value,'$.updated_at') AND g.scheduled_at=json_extract(j.value,'$.scheduled_at') AND g.boxes=json_extract(j.value,'$.boxes') AND g.status=json_extract(j.value,'$.status')))`;
 const bindings=[JSON.stringify(checks),JSON.stringify(checks.flatMap(r=>r.stops)),JSON.stringify(observed)];
 const row=await raw.prepare(`INSERT INTO routing_state(id,revision,data)
 SELECT 1,?,? WHERE NOT EXISTS(SELECT 1 FROM routing_state WHERE id=1) AND ?='initial'
 ${conditions} ON CONFLICT(id) DO NOTHING RETURNING revision`).bind(next,JSON.stringify(data),revision,...bindings).first();
 if(row)return next;
 const updated=await raw.prepare(`UPDATE routing_state SET revision=?,data=? WHERE id=1 AND revision=?
 ${conditions}
 AND NOT EXISTS(SELECT 1 FROM json_each(?) j JOIN delivery_requests g ON g.id=j.value WHERE g.status NOT IN ('Solicitada','Confirmada','Asignada','Cancelada','Rechazada','Sin disponibilidad'))
 RETURNING revision`).bind(next,JSON.stringify(data),revision,...bindings,JSON.stringify(releaseIds)).first();
 if(!updated)throw new RoutingError('Cambió la planificación, una guía o un chofer. Actualiza y genera una nueva propuesta.',409);return next;
}
export async function assertAssignedDriver(id:number,driverId:number|null){const {data,revision}=await routingState();const route=data.routes.find(r=>r.stops.some(s=>s.id===id));if(route&&route.driverId!==driverId)throw new RoutingError('Esta guía está asignada a otro chofer. Administración puede reasignarla.',403);return revision;}
export {defaultProfile,pendingStatuses};
