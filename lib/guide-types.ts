// Tipo de guía: en qué sentido viaja la mercadería. Es independiente del tipo de
// servicio (Supermercado, Minorista…) y el Google Sheet lo usa para el tarifario.
// - Envío: se retira en la bodega del cliente y se entrega en el punto indicado.
// - Retiro y Devolución: se retira en el punto indicado y se lleva a la bodega del cliente.
export const GUIDE_TYPES = ["Envío", "Retiro", "Devolución"] as const;
export type GuideType = (typeof GUIDE_TYPES)[number];
export const DEFAULT_GUIDE_TYPE: GuideType = "Envío";

export function isGuideType(value: unknown): value is GuideType {
  return typeof value === "string" && (GUIDE_TYPES as readonly string[]).includes(value);
}

// Guías que van del punto indicado hacia la bodega del cliente.
export function isInboundGuide(type: string | null | undefined) {
  return type === "Retiro" || type === "Devolución";
}

export function guideTypeLabels(type: string | null | undefined) {
  return isInboundGuide(type)
    ? { company: "Empresa / bodega de destino", point: "Lugar de retiro", address: "Dirección de retiro", date: "Fecha de retiro", time: "Hora de retiro", pointPlaceholder: "Ej. local o persona donde se retira", direction: "Se retira aquí y se lleva a la bodega del cliente" }
    : { company: "Empresa / cliente de retiro", point: "Cliente / destinatario", address: "Dirección de entrega", date: "Fecha de entrega", time: "Hora de entrega", pointPlaceholder: "Ej. Supermaxi, Mi Comisariato o Coral", direction: "Se retira en la bodega del cliente y se entrega aquí" };
}

// Devoluciones: el motivo define la tarifa en el Sheet y el destino indica al chofer
// qué hacer con la mercadería. La dirección alternativa no va al Sheet (se cobra por cajas).
export const RETURN_REASONS = ["Caducados", "Documental"] as const;
export const RETURN_DESTINATIONS = ["Bodega del cliente", "Desechar", "Otra dirección"] as const;
export const DEFAULT_RETURN_DESTINATION = "Bodega del cliente";
export const RETURN_REASON_LABELS: Record<string, string> = {
  Caducados: "Por caducados",
  Documental: "Documental (factura mal hecha)",
};

export type ReturnDetails = { returnReason: string | null; returnDestination: string | null; returnAddress: string };

// Devuelve los datos de devolución coherentes con el tipo de guía o lanza un error legible.
export function normalizeReturnDetails(guideType: string, details: { reason?: unknown; destination?: unknown; address?: unknown }): ReturnDetails {
  if (guideType !== "Devolución") return { returnReason: null, returnDestination: null, returnAddress: "" };
  const reason = details.reason, destination = details.destination ?? DEFAULT_RETURN_DESTINATION;
  if (typeof reason !== "string" || !(RETURN_REASONS as readonly string[]).includes(reason)) throw new Error("Elige el motivo de la devolución: por caducados o documental.");
  if (typeof destination !== "string" || !(RETURN_DESTINATIONS as readonly string[]).includes(destination)) throw new Error("Elige a dónde va la mercadería devuelta.");
  if (destination === "Desechar" && reason !== "Caducados") throw new Error("Solo los productos caducados se pueden desechar.");
  const address = typeof details.address === "string" ? details.address.trim() : "";
  if (destination === "Otra dirección" && !address) throw new Error("Escribe la dirección a la que se lleva la devolución.");
  if (address.length > 300) throw new Error("La dirección de destino es demasiado larga.");
  return { returnReason: reason, returnDestination: destination, returnAddress: destination === "Otra dirección" ? address : "" };
}

// Texto corto para tarjetas: "Por caducados · Desechar".
export function returnSummary(g: { guideType?: string | null; returnReason?: string | null; returnDestination?: string | null; returnAddress?: string | null }) {
  if (g.guideType !== "Devolución" || !g.returnReason) return null;
  const destination = g.returnDestination === "Otra dirección" && g.returnAddress ? `Llevar a: ${g.returnAddress}` : g.returnDestination === "Desechar" ? "Desechar (con fotos)" : `Llevar a: ${g.returnDestination ?? DEFAULT_RETURN_DESTINATION}`;
  return { reason: RETURN_REASON_LABELS[g.returnReason] ?? g.returnReason, destination };
}

export const isDiscardReturn = (g: { guideType?: string | null; returnDestination?: string | null }) => g.guideType === "Devolución" && g.returnDestination === "Desechar";
