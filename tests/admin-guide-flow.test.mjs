import assert from "node:assert/strict";
import test from "node:test";
import { buildGuidePlan, canonicalAdminCompanyName, validateGuideInput } from "../lib/guide-input.ts";

test("deduplicates Wipala aliases in the administrative selector", () => {
  assert.equal(canonicalAdminCompanyName("Wipala"), "Wipala");
  assert.equal(canonicalAdminCompanyName("Wipala Snacks"), "Wipala");
});

test("administrative guide enters the standard guide and canonical Sheets v1 plan", () => {
  const input = validateGuideInput({ punto:"Bodega destino", direccion:"Av. Principal 123", cajas:4, fechaHora:"2026-09-16T10:00", tipoServicio:"Entrega especial", notas:"Prueba aislada" });
  const plan = buildGuidePlan({ id:109, company:"Cliente puntual de prueba", input, source:"Administración Origen", token:"testtoken", createdAt:new Date("2026-09-15T12:00:00Z"), origin:"https://example.test", operationId:"test-create-109" });
  assert.equal(plan.code,"ORI-2026-000109");
  assert.equal(plan.insert.creationSource,"Administración Origen");
  assert.equal(plan.insert.serviceType,"Entrega especial");
  assert.equal(plan.sheetOperation.contractVersion,1);
  assert.equal(plan.sheetOperation.operationId,"test-create-109");
  assert.equal(plan.sheetOperation.operationType,"create");
  assert.equal(plan.sheetOperation.changes.estado,"Solicitada");
  assert.equal(plan.sheetOperation.changes.tipoServicio,"Entrega especial");
  assert.equal(plan.sheetOperation.changes.fechaProgramada,"2026-09-16T10:00");
  assert.equal("direccionEntrega" in plan.sheetOperation.changes,false);
  assert.equal(plan.sheetOperation.notification.direccionEntrega,input.address,"the address travels only for the notification email");
  assert.equal(plan.insert.deliveryAddress,"Av. Principal 123");
});
