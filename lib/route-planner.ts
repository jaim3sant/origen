export const zones = ['Samborondón','Norte','Centro','Sur','Vía a la Costa','Durán','Por ubicar'] as const;
export type Zone = typeof zones[number];
export type RoutingGuide = {id:number;guide_code:string;company:string;delivery_point:string;delivery_address:string;boxes:number;scheduled_at:string;status:string;updated_at:number};
export type DriverProfile = {id:number;vehicle:string;maxBoxes:number;maxStops:number;zones:string[];days:number[]};
export type RoutingDriver = {id:number;name:string;status:string;session_revision:string};
export type PlannedRoute = {id:string;date:string;zone:string;driverId:number;driverName:string;driverVersion:string;vehicle:string;stops:{id:number;version:number;scheduledAt:string;boxes:number}[]};
export type RoutingData = {profiles:DriverProfile[];routes:PlannedRoute[]};
export const pendingStatuses = ['Solicitada','Confirmada','Asignada'];
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function detectZone(g:RoutingGuide):Zone {
 const s=normalize(`${g.delivery_address} ${g.delivery_point}`);
 if(/samborondon|la puntilla|la aurora|daule|entrerios|entre rios/.test(s))return 'Samborondón';
 if(/duran/.test(s))return 'Durán';
 if(/via a la costa|via la costa|chongon|puerto azul|ceibos/.test(s))return 'Vía a la Costa';
 if(/alborada|sauces|garzota|kennedy|urdesa|samanes|pascuales|mucho lote|mapasingue|norte/.test(s))return 'Norte';
 if(/guasmo|esteros|pradera|acacias|sur\b|centenario/.test(s))return 'Sur';
 if(/centro\b|bahia|malecon|9 de octubre/.test(s))return 'Centro';
 return 'Por ubicar';
}
export function defaultProfile(id:number):DriverProfile{return {id,vehicle:'',maxBoxes:0,maxStops:12,zones:[],days:[1,2,3,4,5,6]};}
// Keep the assignment itself for visibility, but reserve current live hours and quantities.
// Cancelled/deleted guides no longer consume a driver's day.
export function currentReservations(existing:PlannedRoute[],guides:RoutingGuide[]):PlannedRoute[]{
 const byId=new Map(guides.map(g=>[g.id,g]));
 return existing.flatMap(route=>route.stops.flatMap(stop=>{
  const g=byId.get(stop.id);if(!g||['Cancelada','Rechazada','Eliminada','Sin disponibilidad'].includes(g.status))return [];
  return [{...route,date:g.scheduled_at.slice(0,10),stops:[{id:g.id,version:g.updated_at,scheduledAt:g.scheduled_at,boxes:g.boxes}]}];
 }));
}
export const vehicleKey=(value:string)=>normalize(value).replace(/[^a-z0-9]/g,'');
export function proposeRoutes(guides:RoutingGuide[], drivers:RoutingDriver[],profiles:DriverProfile[],existing:PlannedRoute[],selected:number[],overrides:Record<string,string>={},reservationGuides:RoutingGuide[]=guides) {
 const routes:PlannedRoute[]=[],exceptions:{guide:RoutingGuide;reason:string;zone:string}[]=[];
 const assigned=new Set(existing.flatMap(r=>r.stops.map(s=>s.id)));
 const reservations=currentReservations(existing,reservationGuides);
 const eligible=drivers.filter(d=>d.status==='active'&&selected.includes(d.id));
 const sorted=guides.filter(g=>pendingStatuses.includes(g.status)&&!assigned.has(g.id)).sort((a,b)=>a.scheduled_at.localeCompare(b.scheduled_at)||a.id-b.id);
 for(const g of sorted){
  const zone=zones.includes(overrides[g.id] as Zone)?overrides[g.id]:detectZone(g),date=g.scheduled_at.slice(0,10),weekday=new Date(date+'T12:00:00Z').getUTCDay();
  let reason='Sin chofer disponible para esta zona, horario o capacidad.';
  if(zone==='Por ubicar')reason='Dirección sin zona reconocible: selecciona la zona y vuelve a proponer.';
  else {
   const candidates=eligible.map(d=>({d,p:profiles.find(p=>p.id===d.id)??defaultProfile(d.id)})).filter(({d,p})=>{
    const day=[...reservations,...routes].filter(r=>r.date===date&&r.driverId===d.id);
    const stops=day.flatMap(r=>r.stops);
    const sameVehicle=vehicleKey(p.vehicle);
    if(sameVehicle&&[...reservations,...routes].some(r=>r.date===date&&r.driverId!==d.id&&vehicleKey(r.vehicle)===sameVehicle&&r.stops.some(s=>s.scheduledAt.slice(11,16)===g.scheduled_at.slice(11,16))))return false;
    return p.days.includes(weekday)&&(!p.zones.length||p.zones.includes(zone))&&stops.length<p.maxStops&&(!p.maxBoxes||(g.boxes>0&&stops.every(s=>s.boxes>0)&&stops.reduce((n,s)=>n+s.boxes,0)+g.boxes<=p.maxBoxes))&&!stops.some(s=>s.scheduledAt.slice(11,16)===g.scheduled_at.slice(11,16));
   }).sort((a,b)=>{
    const score=(id:number)=>{const rr=[...reservations,...routes].filter(r=>r.date===date&&r.driverId===id);return rr.flatMap(r=>r.stops).length+(rr.length&&!rr.some(r=>r.zone===zone)?3:0)};
    return score(a.d.id)-score(b.d.id)||a.d.id-b.d.id;
   });
   if(candidates.length){const {d,p}=candidates[0];let r=routes.find(r=>r.date===date&&r.driverId===d.id&&r.zone===zone);if(!r){r={id:crypto.randomUUID(),date,zone,driverId:d.id,driverName:d.name,driverVersion:d.session_revision,vehicle:p.vehicle,stops:[]};routes.push(r)}r.stops.push({id:g.id,version:g.updated_at,scheduledAt:g.scheduled_at,boxes:g.boxes});continue;}
  }
  exceptions.push({guide:g,reason,zone});
 }
 return {routes,exceptions};
}
