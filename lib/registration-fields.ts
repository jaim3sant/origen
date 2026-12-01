export const pointRanges = ["1–10", "11–20", "21–30", "31 o más"] as const;
export const deliveryChannels = ["Supermercados", "Tiendas minoristas", "Cliente final", "Canal Horeca", "Otros"] as const;
export const loadUnits = ["Caja", "Bulto", "Saco", "Pallet", "Otra"] as const;
export const pickupDays = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"] as const;
export type RegistrationData = {
 legalName: string; tradeName: string; ruc: string; contactName: string; contactRole: string; contactPhone: string; contactEmail: string;
 billingSame: boolean; billingName: string; billingPhone: string; billingEmail: string;
 warehouseName: string; pickupAddress: string; pickupMap: string; pickupSame: boolean; pickupContact: string; pickupPhone: string;
 pickupDays: string[]; pickupFrom: string; pickupTo: string; pickupNotes: string;
 pointRange: string; channels: string[]; otherChannel: string; mainDestinations: string;
 productType: string; units: string[]; otherUnit: string; approximateLoad: string; specialConditions: string; consent: boolean;
};
export const emptyRegistration = (): RegistrationData => ({ legalName:"",tradeName:"",ruc:"",contactName:"",contactRole:"",contactPhone:"",contactEmail:"",billingSame:true,billingName:"",billingPhone:"",billingEmail:"",warehouseName:"",pickupAddress:"",pickupMap:"",pickupSame:true,pickupContact:"",pickupPhone:"",pickupDays:["Lunes","Martes","Miércoles","Jueves","Viernes"],pickupFrom:"08:00",pickupTo:"17:00",pickupNotes:"",pointRange:"",channels:[],otherChannel:"",mainDestinations:"",productType:"",units:["Caja"],otherUnit:"",approximateLoad:"",specialConditions:"",consent:false });
export function validateRegistration(input: unknown): RegistrationData {
 if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Completa la ficha de registro.");
 const data = input as Record<string, unknown>, result = emptyRegistration();
 const required = ["legalName","ruc","contactName","contactPhone","contactEmail","warehouseName","pickupAddress","pickupMap","pickupFrom","pickupTo","pointRange","mainDestinations","productType"];
 for(const key of Object.keys(result)) {
  const value = data[key];
  if(typeof result[key as keyof RegistrationData] === "string") {
   const max = ["pickupNotes","mainDestinations","specialConditions"].includes(key) ? 1500 : ["pickupAddress","pickupMap","approximateLoad"].includes(key) ? 400 : 120;
   if(value !== undefined && typeof value !== "string") throw new Error("Revisa los datos de la ficha.");
   const text = typeof value === "string" ? value.trim() : "";
   if(text.length > max || (required.includes(key) && !text)) throw new Error("Completa los campos obligatorios y revisa la longitud de los textos.");
   Object.assign(result,{[key]:text});
  }
 }
 for(const key of ["billingSame","pickupSame","consent"] as const) result[key] = data[key] === true;
 for(const [key,allowed] of [["pickupDays",pickupDays],["channels",deliveryChannels],["units",loadUnits]] as const) {
  const value=data[key];
  if(!Array.isArray(value) || value.length < 1 || value.length > allowed.length || value.some(v=>typeof v!=="string" || !(allowed as readonly string[]).includes(v))) throw new Error("Selecciona días de retiro, canales y unidades de carga válidos.");
  result[key]=[...new Set(value)];
 }
 if(!/^\d{13}$/.test(result.ruc) || /^0+$/.test(result.ruc)) throw new Error("El RUC debe contener 13 dígitos.");
 if(!(pointRanges as readonly string[]).includes(result.pointRange)) throw new Error("Selecciona el rango de puntos de entrega.");
 if(result.billingSame) {result.billingName=result.contactName;result.billingPhone=result.contactPhone;result.billingEmail=result.contactEmail;}
 if(result.pickupSame) {result.pickupContact=result.contactName;result.pickupPhone=result.contactPhone;}
 for(const field of ["contactEmail","billingEmail"] as const) if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result[field])) throw new Error("Revisa los correos de contacto y facturación.");
 for(const field of ["contactPhone","billingPhone","pickupPhone"] as const) if(!/^[+()\d\s.-]{7,25}$/.test(result[field])) throw new Error("Revisa los teléfonos de contacto.");
 if(!result.billingName || !result.pickupContact) throw new Error("Completa los contactos de facturación y retiro.");
 try { const url=new URL(result.pickupMap); if(!["https:","http:"].includes(url.protocol)) throw new Error(); } catch {throw new Error("Ingresa un enlace de ubicación válido de Maps o Waze.");}
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(result.pickupFrom) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(result.pickupTo) || result.pickupFrom >= result.pickupTo) throw new Error("El horario de cierre debe ser posterior al horario de apertura.");
 if(result.channels.includes("Otros") && !result.otherChannel) throw new Error("Indica el otro canal de entrega.");
 if(result.units.includes("Otra") && !result.otherUnit) throw new Error("Indica la otra unidad de carga.");
 if(!result.channels.includes("Otros"))result.otherChannel="";
 if(!result.units.includes("Otra"))result.otherUnit="";
 if(!result.consent) throw new Error("Autoriza el uso de los datos para gestionar tu registro.");
 result.tradeName ||= result.legalName;
 return result;
}
