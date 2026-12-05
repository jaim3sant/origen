import assert from "node:assert/strict";
import test from "node:test";
import { buildGuideEditPatch, guideToEditForm, localDateTimeInput } from "../lib/admin-guide-edit.ts";

// Snapshot of ORI-2026-000098 read from production D1 before this change.
const supermercado = {
  id: 98,
  company: "The Pink Stuff",
  deliveryPoint: "Coral Supermercados",
  deliveryAddress: "Bodegas Inmoconsa",
  boxes: 2,
  boxesDelivered: null,
  scheduledAt: "2026-09-14T08:00",
  deliveredAt: "2026-09-15T18:48:00.000Z",
  serviceType: "Supermercado",
  status: "Entregada",
  notes: "",
};

test("the editor preloads every permitted current D1 value", () => {
  assert.deepEqual(guideToEditForm(supermercado), {
    guideType: "Envío",
    returnReason: "",
    returnDestination: "Bodega del cliente",
    returnAddress: "",
    company: "The Pink Stuff",
    deliveryPoint: "Coral Supermercados",
    deliveryAddress: "Bodegas Inmoconsa",
    deliveryLocation: null,
    boxes: "2",
    scheduledAt: "2026-09-14T08:00",
    deliveredAt: localDateTimeInput(supermercado.deliveredAt),
    status: "Entregada",
    notes: "",
  });
});

test("changing only requested boxes produces a boxes-only patch", () => {
  const edit = guideToEditForm(supermercado);
  edit.boxes = "3";
  assert.deepEqual(buildGuideEditPatch(supermercado, edit), { id: 98, boxes: 3 });
});

test("the map location is preloaded and only sent when it changes", () => {
  const located = { ...supermercado, deliveryPlaceId: "abc", deliveryLat: -2.1, deliveryLng: -79.9 };
  const edit = guideToEditForm(located);
  assert.deepEqual(edit.deliveryLocation, { placeId: "abc", lat: -2.1, lng: -79.9 });
  assert.deepEqual(buildGuideEditPatch(located, edit), { id: 98 });
  edit.deliveryLocation = null;
  assert.deepEqual(buildGuideEditPatch(located, edit), { id: 98, deliveryLocation: null });
});

test("opening and saving does not submit protected operational fields", () => {
  const guide = { ...supermercado, serviceType: null };
  const edit = guideToEditForm(guide);
  edit.notes = "Corrección administrativa";
  const patch = buildGuideEditPatch(guide, edit);
  assert.deepEqual(patch, { id: 98, notes: "Corrección administrativa" });
  assert.equal("boxesDelivered" in patch, false);
  assert.equal("serviceType" in patch, false);
});

test("changing only the guide type sends just that field", () => {
  const form = guideToEditForm({ ...supermercado, guideType: "Envío" });
  assert.deepEqual(buildGuideEditPatch({ ...supermercado, guideType: "Devolución", returnReason: "Caducados" }, { ...guideToEditForm({ ...supermercado, guideType: "Devolución", returnReason: "Caducados" }), guideType: "Envío" }), { id: 98, guideType: "Envío" });
  assert.deepEqual(buildGuideEditPatch({ ...supermercado, guideType: "Envío" }, { ...form, guideType: "Devolución", returnReason: "Caducados" }), { id: 98, guideType: "Devolución", returnReason: "Caducados", returnDestination: "Bodega del cliente", returnAddress: "" });
  assert.deepEqual(buildGuideEditPatch({ ...supermercado, guideType: "Devolución" }, guideToEditForm({ ...supermercado, guideType: "Devolución" })), { id: 98 });
});
