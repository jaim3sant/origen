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
