export const operationalStatuses = [
  "Solicitada",
  "Confirmada",
  "Retirada",
  "En ruta",
  "Entregada",
  "Entrega parcial",
  "No entregada",
  "No receptada",
  "Cancelación solicitada",
  "Cancelada",
] as const;

export function normalizeDeliveryStatus(status: string) {
  if (status === "Asignada") return "Confirmada";
  if (status === "Carga retirada") return "Retirada";
  if (status === "Rechazada") return "Cancelada";
  return status;
}
