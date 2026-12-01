// Ubicación exacta de una entrega elegida en Google Maps. Es opcional: las guías
// antiguas (o las creadas sin el selector) solo tienen la dirección escrita.
export type DeliveryLocation = { placeId: string | null; lat: number; lng: number };

export function parseDeliveryLocation(value: unknown): DeliveryLocation | null {
  if (value === null || value === undefined) return null;
  const { placeId, lat, lng } = value as Record<string, unknown>;
  if (
    typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180 ||
    (placeId != null && (typeof placeId !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(placeId)))
  )
    throw new Error("La ubicación seleccionada en el mapa no es válida");
  const round = (n: number) => Math.round(n * 1e7) / 1e7;
  return { placeId: (placeId as string | null | undefined) || null, lat: round(lat), lng: round(lng) };
}

type MappableGuide = {
  deliveryAddress?: string | null;
  deliveryPoint?: string | null;
  deliveryPlaceId?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
};

export const hasCoordinates = (g: MappableGuide) =>
  typeof g.deliveryLat === "number" && typeof g.deliveryLng === "number";

// Abre el lugar exacto si se eligió en el mapa; si no, busca la dirección escrita.
export function googleMapsUrl(g: MappableGuide) {
  const url = new URL("https://www.google.com/maps/search/?api=1");
  if (hasCoordinates(g)) {
    url.searchParams.set("query", `${g.deliveryLat},${g.deliveryLng}`);
    if (g.deliveryPlaceId) url.searchParams.set("query_place_id", g.deliveryPlaceId);
  } else url.searchParams.set("query", g.deliveryAddress || g.deliveryPoint || "");
  return url.toString();
}

export function wazeUrl(g: MappableGuide) {
  return hasCoordinates(g)
    ? `https://waze.com/ul?ll=${g.deliveryLat},${g.deliveryLng}&navigate=yes`
    : `https://waze.com/ul?q=${encodeURIComponent(g.deliveryAddress || g.deliveryPoint || "")}&navigate=yes`;
}
