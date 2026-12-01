"use client";
import { FormEvent, useRef, useState } from "react";
import AddressField from "../components/AddressField";
import { googleMapsUrl, type DeliveryLocation } from "../../lib/delivery-location";
import { mapsAvailable } from "../../lib/google-maps";
import { emptyRegistration, validateRegistration, pointRanges, deliveryChannels, loadUnits, pickupDays, type RegistrationData } from "../../lib/registration-fields";
const steps=["Empresa y contactos","Lugar de retiro","Entregas","Operación"];
type FieldProps={label:string;value:string;onChange:(v:string)=>void;required?:boolean;type?:string;max?:number;area?:boolean;hint?:string;pattern?:string;inputMode?:"numeric"|"tel"};
function Field({label,value,onChange,required=false,type="text",max=120,area=false,hint,pattern,inputMode}:FieldProps){return <label>{label}{required&&<span className="reg-required"> *</span>}{area?<textarea required={required} maxLength={max} value={value} onChange={e=>onChange(e.target.value)} rows={3}/>:<input type={type} pattern={pattern} inputMode={inputMode} required={required} maxLength={max} value={value} onChange={e=>onChange(e.target.value)}/>} {hint&&<small>{hint}</small>}</label>;}
export default function Registro(){
 const [data,setData]=useState<RegistrationData>(emptyRegistration),[step,setStep]=useState(0),[error,setError]=useState(""),[saving,setSaving]=useState(false),[reference,setReference]=useState("");
 const [website,setWebsite]=useState("");const [pickupLocation,setPickupLocation]=useState<DeliveryLocation|null>(null);const generatedMap=useRef("");
 function setPickupAddress(address:string,location:DeliveryLocation|null){setPickupLocation(location);
  // Al elegir el lugar en el mapa, el enlace se completa solo; si se quita, se borra el enlace generado.
  const link=location?googleMapsUrl({deliveryAddress:address,deliveryPlaceId:location.placeId,deliveryLat:location.lat,deliveryLng:location.lng}):"";
  setData(d=>({...d,pickupAddress:address,pickupMap:link||(d.pickupMap===generatedMap.current?"":d.pickupMap)}));generatedMap.current=link;}const inFlight=useRef(false),attempt=useRef<{payload:string;id:string}|null>(null),top=useRef<HTMLElement>(null);
 function set<K extends keyof RegistrationData>(key:K,value:RegistrationData[K]){setData(d=>({...d,[key]:value}));}
 function field(key:keyof RegistrationData,label:string,required=false,options:Partial<FieldProps>={}){return <Field label={label} value={String(data[key])} onChange={v=>set(key,v as never)} required={required} {...options}/>;}
 function choices(key:"channels"|"units"|"pickupDays",options:readonly string[]){return <div className="reg-choices">{options.map(value=><label key={value}><input type="checkbox" checked={data[key].includes(value)} onChange={e=>set(key,e.target.checked?[...data[key],value]:data[key].filter(v=>v!==value))}/>{value}</label>)}</div>;}
 function jump(next:number){setError("");setStep(next);top.current?.scrollIntoView({behavior:"smooth",block:"start"});}
 async function submit(e:FormEvent){e.preventDefault();if(inFlight.current)return;setError("");
  if(step===1 && (!data.pickupDays.length || data.pickupFrom>=data.pickupTo)){setError("Selecciona los días y un horario de retiro con cierre posterior a la apertura.");return;}
  if(step===2 && !data.channels.length){setError("Selecciona al menos un canal de entrega.");return;}
  if(step<3){jump(step+1);return;}
  try{
   const normalized=validateRegistration(data),payload=JSON.stringify(normalized);
   if(attempt.current?.payload!==payload)attempt.current={payload,id:typeof crypto.randomUUID==="function"?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("")};
   inFlight.current=true;setSaving(true);
   const response=await fetch("/api/registro",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({data:normalized,requestId:attempt.current.id,website})});
   const result=await response.json();if(!response.ok)throw new Error(result.error||"No se pudo enviar la ficha.");
   setReference(result.reference);setData(emptyRegistration());setPickupLocation(null);generatedMap.current="";top.current?.scrollIntoView({behavior:"smooth",block:"start"});
  }catch(e){setError(e instanceof Error?e.message:"No se pudo enviar la ficha.");}finally{inFlight.current=false;setSaving(false);}
 }
 return <main className="registration-shell" ref={top}>
  <header className="registration-top"><a href="/"><img src="/brand/origen-logo-transparent.png" alt="Origen Logistics"/></a><a href="/">Ya tengo acceso →</a></header>
  <section className="registration-intro"><span className="eyebrow">EMPECEMOS POR EL ORIGEN</span><h1>Tu operación,<br/>bien conectada.</h1><p>Cuéntanos cómo trabajas para coordinar tus retiros y entregas desde el primer día.</p></section>
  {reference?<section className="registration-success" role="status"><span className="eyebrow">FICHA RECIBIDA</span><h2>Gracias por dar el primer paso.</h2><p>Origen revisará tu información antes de habilitar el acceso al portal.</p><strong>{reference}</strong><p>Conserva esta referencia. No es necesario volver a enviar la ficha.</p><a className="reg-primary" href="/">Volver al portal</a></section>:<>
   <nav className="registration-steps" aria-label="Progreso del registro">{steps.map((name,i)=><div key={name} className={i===step?"current":i<step?"complete":""} aria-current={i===step?"step":undefined}><b>{i<step?"✓":i+1}</b><span>{name}</span></div>)}</nav>
   <form className="registration-card" onSubmit={submit}>
    <span className="eyebrow">PASO {step+1} DE 4</span><h2>{steps[step]}</h2><p className="reg-intro-note">{step===0?"Los contactos correctos para una coordinación ágil.":step===1?"Dónde y cuándo retiraremos tu mercadería.":step===2?"Ayúdanos a conocer el alcance de tus entregas.":"Los detalles de la carga que debemos tener en cuenta."}</p>
    {step===0&&<><div className="registration-grid">
     {field("legalName","Razón social",true)}{field("tradeName","Nombre comercial",false,{hint:"Si es igual a la razón social, déjalo vacío."})}{field("ruc","RUC",true,{max:13,pattern:"[0-9]{13}",inputMode:"numeric",hint:"13 dígitos, sin espacios ni guiones."})}
    </div><h3>Contacto operativo</h3><div className="registration-grid">{field("contactName","Nombre y apellido",true)}{field("contactRole","Cargo (opcional)")}{field("contactPhone","Celular / WhatsApp",true,{type:"tel"})}{field("contactEmail","Correo operativo",true,{type:"email"})}</div>
    <h3>Contacto de facturación</h3><label className="reg-check"><input type="checkbox" checked={data.billingSame} onChange={e=>set("billingSame",e.target.checked)}/>Usar el mismo contacto operativo</label>
    {!data.billingSame&&<div className="registration-grid">{field("billingName","Nombre de contacto",true)}{field("billingPhone","Celular / WhatsApp de facturación",true,{type:"tel"})}{field("billingEmail","Correo de facturación",true,{type:"email"})}</div>}</>}
    {step===1&&<><div className="registration-grid">{field("warehouseName","Nombre de planta / bodega",true)}{field("pickupMap","Enlace de ubicación: Google Maps o Waze",true,{type:"url",max:400,hint:mapsAvailable()?"Se completa solo al buscar la dirección en el mapa.":undefined})}</div>
     <AddressField className="registration-address" label={<>Dirección completa de retiro<span className="reg-required"> *</span></>} required maxLength={400} address={data.pickupAddress} location={pickupLocation} searchHint={data.warehouseName||data.tradeName||data.legalName} placeholder="Calle, número y referencias, o búscala en el mapa" onChange={setPickupAddress} onPick={place=>{if(!data.warehouseName.trim()&&place.name)set("warehouseName",place.name);}}/>
     <h3>Contacto en planta o bodega</h3><label className="reg-check"><input type="checkbox" checked={data.pickupSame} onChange={e=>set("pickupSame",e.target.checked)}/>Usar el mismo contacto operativo</label>{!data.pickupSame&&<div className="registration-grid">{field("pickupContact","Persona de contacto en planta",true)}{field("pickupPhone","Celular / WhatsApp en planta",true,{type:"tel"})}</div>}
     <h3>Días disponibles para retiro</h3>{choices("pickupDays",pickupDays)}<div className="registration-grid">{field("pickupFrom","Disponible desde",true,{type:"time"})}{field("pickupTo","Disponible hasta",true,{type:"time"})}</div>{field("pickupNotes","Indicaciones especiales de acceso o retiro (opcional)",false,{area:true,max:1500})}</>}
    {step===2&&<><label>Puntos de entrega aproximados <span className="reg-required">*</span><select required value={data.pointRange} onChange={e=>set("pointRange",e.target.value)}><option value="">Selecciona un rango</option>{pointRanges.map(v=><option key={v}>{v}</option>)}</select></label><h3>Canales de entrega</h3><p className="reg-help">Puedes seleccionar más de uno.</p>{choices("channels",deliveryChannels)}{data.channels.includes("Otros")&&field("otherChannel","¿Qué otro canal manejas?",true)}{field("mainDestinations","Principales puntos de entrega",true,{area:true,max:1500,hint:"Ej. cadenas, tiendas, zonas o ciudades donde entregas."})}</>}
    {step===3&&<>{field("productType","¿Qué productos transportaremos?",true)}<h3>Unidades habituales de carga</h3>{choices("units",loadUnits)}{data.units.includes("Otra")&&field("otherUnit","Indica la otra unidad de carga",true)}{field("approximateLoad","Cantidad aproximada por despacho (opcional)",false,{max:400,hint:"Ej. 20 cajas o 2 pallets. Puedes indicar un rango."})}{field("specialConditions","Condiciones especiales de la mercadería (opcional)",false,{area:true,max:1500,hint:"Fragilidad, manipulación, requisitos de acceso u otras indicaciones."})}<label className="reg-check reg-consent"><input type="checkbox" required checked={data.consent} onChange={e=>set("consent",e.target.checked)}/>Autorizo a Origen Logistics a utilizar estos datos para evaluar mi registro, coordinar los servicios y gestionar la facturación.</label><p className="reg-help">Enviar esta ficha no activa un usuario ni agenda entregas. Origen revisará la información antes de habilitar el acceso.</p></>}
    <label className="registration-honeypot" aria-hidden="true">Sitio web<input tabIndex={-1} autoComplete="off" value={website} onChange={e=>setWebsite(e.target.value)}/></label>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="registration-actions">{step>0?<button type="button" disabled={saving} onClick={()=>jump(step-1)}>← Anterior</button>:<span>Los campos con * son obligatorios.</span>}<button className="reg-primary" disabled={saving}>{saving?"Enviando…":step===3?"Enviar ficha a Origen":"Continuar →"}</button></div>
   </form>
  </>}
  <footer>Origen Logistics · La última milla. Bien hecha.</footer>
 </main>;
}
