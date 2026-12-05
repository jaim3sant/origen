// Tipo de guía. Es independiente del tipo de servicio (Supermercado, Minorista…) y el
// Google Sheet lo usa para el tarifario.
// - Envío: la guía normal. Se muestra como "Envío/Retiro": un retiro tiene el mismo
//   precio y las mismas opciones que un envío, así que internamente no se distingue.
// - Devolución: mercadería que vuelve, con su motivo y su destino.
export const GUIDE_TYPES = ["Envío", "Devolución"] as const;
export type GuideType = (typeof GUIDE_TYPES)[number];
export const DEFAULT_GUIDE_TYPE: GuideType = "Envío";
export const GUIDE_TYPE_LABELS: Record<GuideType, string> = { "Envío": "Envío/Retiro", "Devolución": "Devolución" };

export function guideTypeLabel(type: string | null | undefined) {
  return GUIDE_TYPE_LABELS[(type || DEFAULT_GUIDE_TYPE) as GuideType] ?? type ?? "";
}

export function isGuideType(value: unknown): value is GuideType {
  return typeof value === "string" && (GUIDE_TYPES as readonly string[]).includes(value);
}

// "Retiro" fue un tipo propio por poco tiempo; una página abierta antes del cambio aún
// podría enviarlo. Es una guía normal, así que se guarda como Envío.
export function normalizeGuideType<T>(value: T): T | GuideType {
  return value === "Retiro" ? DEFAULT_GUIDE_TYPE : value;
}

// Guías que van del punto indicado hacia la bodega del cliente.
export function isInboundGuide(type: string | null | undefined) {
  return type === "Devolución";
}

export function guideTypeLabels(type: string | null | undefined) {
  return isInboundGuide(type)
    ? { company: "Empresa / bodega de destino", point: "Establecimiento de retiro", address: "Dirección de retiro", date: "Fecha de retiro", time: "Hora de retiro", pointPlaceholder: "Ej: Supermaxi", direction: "Se retira aquí y se lleva a la bodega del cliente" }
    : { company: "Empresa / cliente de retiro", point: "Cliente / destinatario", address: "Dirección de entrega", date: "Fecha de entrega", time: "Hora de entrega", pointPlaceholder: "Ej. Supermaxi, Mi Comisariato o Coral", direction: "Se retira en la bodega del cliente y se entrega aquí" };
}

// Devoluciones: el motivo define la tarifa en el Sheet y el destino indica al chofer
// qué hacer con la mercadería. La dirección alternativa no va al Sheet (se cobra por cajas).
// Los valores internos (Caducados, Documental) son los que usa la fórmula del Sheet; en
// pantalla se muestran como "Por descarte" y "Devolución comercial".
export const RETURN_REASONS = ["Caducados", "Documental"] as const;
export const RETURN_DESTINATIONS = ["Bodega del cliente", "Desechar", "Otra dirección"] as const;
export const DEFAULT_RETURN_DESTINATION = "Bodega del cliente";
export const RETURN_REASON_LABELS: Record<string, string> = {
  Caducados: "Por descarte",
  Documental: "Devolución comercial",
};

export type ReturnDetails = { returnReason: string | null; returnDestination: string | null; returnAddress: string };

// Devuelve los datos de devolución coherentes con el tipo de guía o lanza un error legible.
export function normalizeReturnDetails(guideType: string, details: { reason?: unknown; destination?: unknown; address?: unknown }): ReturnDetails {
  if (guideType !== "Devolución") return { returnReason: null, returnDestination: null, returnAddress: "" };
  const reason = details.reason, destination = details.destination ?? DEFAULT_RETURN_DESTINATION;
  if (typeof reason !== "string" || !(RETURN_REASONS as readonly string[]).includes(reason)) throw new Error("Elige el motivo de la devolución: por descarte o devolución comercial.");
  if (typeof destination !== "string" || !(RETURN_DESTINATIONS as readonly string[]).includes(destination)) throw new Error("Elige a dónde va la mercadería devuelta.");
  if (destination === "Desechar" && reason !== "Caducados") throw new Error("Solo las devoluciones por descarte se pueden desechar.");
  const address = typeof details.address === "string" ? details.address.trim() : "";
  if (destination === "Otra dirección" && !address) throw new Error("Escribe la dirección a la que se lleva la devolución.");
  if (address.length > 300) throw new Error("La dirección de destino es demasiado larga.");
  return { returnReason: reason, returnDestination: destination, returnAddress: destination === "Otra dirección" ? address : "" };
}

// Texto corto para tarjetas: "Por descarte · Desechar".
export function returnSummary(g: { guideType?: string | null; returnReason?: string | null; returnDestination?: string | null; returnAddress?: string | null }) {
  if (g.guideType !== "Devolución" || !g.returnReason) return null;
  const destination = g.returnDestination === "Otra dirección" && g.returnAddress ? `Llevar a: ${g.returnAddress}` : g.returnDestination === "Desechar" ? "Desechar (con fotos)" : `Llevar a: ${g.returnDestination ?? DEFAULT_RETURN_DESTINATION}`;
  return { reason: RETURN_REASON_LABELS[g.returnReason] ?? g.returnReason, destination };
}

export const isDiscardReturn = (g: { guideType?: string | null; returnDestination?: string | null }) => g.guideType === "Devolución" && g.returnDestination === "Desechar";
