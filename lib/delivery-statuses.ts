export const operationalStatuses = [
  "Solicitada",
  "Confirmada",
  "Retirada",
  "En ruta",
  "Entregada",
  "Entrega parcial",
  "No entregada",
  "No receptada",
  // Origen no puede atender la guía (operatividad u otro motivo). Lo marca administración
  // con un motivo obligatorio y se avisa al cliente por correo.
  "Sin disponibilidad",
  "Cancelación solicitada",
  "Cancelada",
] as const;

export function normalizeDeliveryStatus(status: string) {
  if (status === "Asignada") return "Confirmada";
  if (status === "Carga retirada") return "Retirada";
  if (status === "Rechazada") return "Cancelada";
  return status;
}

// Estados desde los que administración puede marcar una guía como "Sin disponibilidad".
export const unavailableFromStatuses = ["Solicitada", "Confirmada"] as const;
