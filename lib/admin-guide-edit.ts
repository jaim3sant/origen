import type { DeliveryLocation } from "./delivery-location";
import { DEFAULT_GUIDE_TYPE, DEFAULT_RETURN_DESTINATION } from "./guide-types";

export type EditableGuide = {
  id: number;
  company: string;
  deliveryPoint: string;
  deliveryAddress: string;
  deliveryPlaceId?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  boxes: number;
  boxesDelivered: number | null;
  scheduledAt: string;
  deliveredAt: string | null;
  serviceType: string | null;
  guideType?: string | null;
  returnReason?: string | null;
  returnDestination?: string | null;
  returnAddress?: string | null;
  status: string;
  notes: string;
};

export type GuideEditForm = {
  guideType: string;
  returnReason: string;
  returnDestination: string;
  returnAddress: string;
  company: string;
  deliveryPoint: string;
  deliveryAddress: string;
  deliveryLocation: DeliveryLocation | null;
  boxes: string;
  scheduledAt: string;
  deliveredAt: string;
  status: string;
  notes: string;
};

export function localDateTimeInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const part = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}T${part(date.getHours())}:${part(date.getMinutes())}`;
}

export function guideLocation(guide: EditableGuide): DeliveryLocation | null {
  return typeof guide.deliveryLat === "number" && typeof guide.deliveryLng === "number"
    ? { placeId: guide.deliveryPlaceId ?? null, lat: guide.deliveryLat, lng: guide.deliveryLng }
    : null;
}

export function guideToEditForm(guide: EditableGuide): GuideEditForm {
  return {
    guideType: guide.guideType || DEFAULT_GUIDE_TYPE,
    returnReason: guide.returnReason ?? "",
    returnDestination: guide.returnDestination ?? DEFAULT_RETURN_DESTINATION,
    returnAddress: guide.returnAddress ?? "",
    company: guide.company,
    deliveryPoint: guide.deliveryPoint,
    deliveryAddress: guide.deliveryAddress,
    deliveryLocation: guideLocation(guide),
    boxes: String(guide.boxes),
    scheduledAt: guide.scheduledAt.slice(0, 16),
    deliveredAt: localDateTimeInput(guide.deliveredAt),
    status: guide.status,
    notes: guide.notes,
  };
}

export function buildGuideEditPatch(guide: EditableGuide, edit: GuideEditForm) {
  const boxes = Number(edit.boxes);
  const patch: Record<string, unknown> = { id: guide.id };

  if (edit.guideType !== (guide.guideType || DEFAULT_GUIDE_TYPE)) patch.guideType = edit.guideType;
  // Los datos de devolución se envían juntos para que el servidor los valide como un todo.
  if (edit.guideType === "Devolución" && (
    patch.guideType !== undefined ||
    edit.returnReason !== (guide.returnReason ?? "") ||
    edit.returnDestination !== (guide.returnDestination ?? DEFAULT_RETURN_DESTINATION) ||
    edit.returnAddress !== (guide.returnAddress ?? "")
  )) Object.assign(patch, { returnReason: edit.returnReason || null, returnDestination: edit.returnDestination, returnAddress: edit.returnAddress });
  if (edit.company !== guide.company) patch.company = edit.company;
  if (edit.deliveryPoint !== guide.deliveryPoint) patch.deliveryPoint = edit.deliveryPoint;
  if (edit.deliveryAddress !== guide.deliveryAddress) patch.deliveryAddress = edit.deliveryAddress;
  if (JSON.stringify(edit.deliveryLocation) !== JSON.stringify(guideLocation(guide))) patch.deliveryLocation = edit.deliveryLocation;
  if (boxes !== guide.boxes) patch.boxes = boxes;
  if (edit.scheduledAt !== guide.scheduledAt.slice(0, 16)) patch.scheduledAt = edit.scheduledAt;
  if (edit.deliveredAt !== localDateTimeInput(guide.deliveredAt)) patch.deliveredAt = edit.deliveredAt || null;
  if (edit.status !== guide.status) patch.status = edit.status;
  if (edit.notes !== guide.notes) patch.notes = edit.notes;

  return patch;
}
