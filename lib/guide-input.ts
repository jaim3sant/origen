import { parseDeliveryLocation, type DeliveryLocation } from "./delivery-location.ts";
import { DEFAULT_GUIDE_TYPE, isGuideType } from "./guide-types.ts";

export const SERVICE_TYPES = ["Supermercado", "Minorista", "Entrega especial"] as const;
export type CreationSource = "Cliente" | "Administración Origen";
export type GuideInput = { punto?: string; direccion?: string; ubicacion?: DeliveryLocation | null; cajas?: string | number; cantidadPendiente?: boolean; fechaHora?: string; notas?: string; tipoServicio?: string; tipoGuia?: string };

export function canonicalAdminCompanyName(name: string) {
  const normalized = name.trim().toLocaleLowerCase("es");
  return normalized === "wipala" || normalized === "wipala snacks" ? "Wipala" : name.trim();
}

export function validateGuideInput(input: GuideInput) {
  const boxes = input.cantidadPendiente ? 0 : Number(input.cajas);
  if (!input.punto?.trim() || !input.direccion?.trim() || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.fechaHora ?? "") || !Number.isInteger(boxes) || boxes < 0 || (!input.cantidadPendiente && boxes < 1)) {
    throw new Error("Revisa los datos de cada pedido, incluida la dirección de entrega");
  }
  if (input.tipoServicio && !SERVICE_TYPES.includes(input.tipoServicio as typeof SERVICE_TYPES[number])) throw new Error("Tipo de servicio inválido");
  if (input.tipoGuia !== undefined && !isGuideType(input.tipoGuia)) throw new Error("Tipo de guía inválido");
  const location = parseDeliveryLocation(input.ubicacion);
  return { boxes, point: input.punto.trim(), address: input.direccion.trim(), location, scheduledAt: input.fechaHora!, notes: input.notas?.trim() ?? "", serviceType: input.tipoServicio || undefined, guideType: input.tipoGuia ?? DEFAULT_GUIDE_TYPE };
}

import { createSheetOperationV1, sheetsGuideTypeEnabled } from "./google-sheets-sync.ts";

export function buildGuidePlan(params: { id: number; company: string; input: ReturnType<typeof validateGuideInput>; source: CreationSource; token: string; createdAt: Date; origin: string; operationId?: string }) {
  const code = `ORI-${params.createdAt.getFullYear()}-${String(params.id).padStart(6, "0")}`;
  return {
    code,
    insert: { company: params.company, deliveryPoint: params.input.point, deliveryAddress: params.input.address, deliveryPlaceId: params.input.location?.placeId ?? null, deliveryLat: params.input.location?.lat ?? null, deliveryLng: params.input.location?.lng ?? null, boxes: params.input.boxes, scheduledAt: params.input.scheduledAt, notes: params.input.notes, serviceType: params.input.serviceType, guideType: params.input.guideType, creationSource: params.source, trackingToken: params.token },
    sheetOperation: createSheetOperationV1({
      operationId: params.operationId,
      operationType: "create",
      codigoGuia: code,
      changes: { fechaCreacion: params.createdAt.toISOString(), empresa: params.company, puntoEntrega: params.input.point, estado: "Solicitada", cajasSolicitadas: params.input.boxes, ...(params.input.serviceType ? { tipoServicio: params.input.serviceType } : {}), ...(sheetsGuideTypeEnabled() ? { tipoGuia: params.input.guideType } : {}), fechaProgramada: params.input.scheduledAt, notas: params.input.notes, enlaceSeguimiento: `${params.origin}/seguimiento?token=${params.token}` },
      notification: { direccionEntrega: params.input.address },
    }),
  };
}
