import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const api = readFileSync(new URL("../app/api/guias/route.ts", import.meta.url), "utf8");
const panel = readFileSync(new URL("../app/panel/page.tsx", import.meta.url), "utf8");
const sync = readFileSync(new URL("../lib/google-sheets-sync.ts", import.meta.url), "utf8");

test("administrative editor exposes only its permitted source fields", () => {
  for (const field of ["company","deliveryPoint","deliveryAddress","boxes","scheduledAt","deliveredAt","status","notes"]) {
    assert.match(panel, new RegExp(`edicion\\.${field}`));
    assert.match(api, new RegExp(`body\\.${field}`));
  }
  assert.doesNotMatch(panel, /edicion\.(boxesDelivered|serviceType)/);
});

test("administrative edit patches never include delivered boxes or service type", () => {
  assert.doesNotMatch(readFileSync(new URL("../lib/admin-guide-edit.ts", import.meta.url), "utf8"), /patch\.(boxesDelivered|serviceType)/);
});

test("editable Sheet fields use canonical v1 changes", () => {
  for (const property of ["empresa","puntoEntrega","cajasSolicitadas","cajasEntregadas","fechaProgramada","fechaEntregaReal","tipoServicio","estado","notas"]) {
    assert.match(api, new RegExp(`sheetChanges\\.${property}`));
  }
  assert.doesNotMatch(api, /sheetChanges\.(direccionEntrega|fechaConfirmacion|semanaEntrega|controlCajas|tarifaCalculada|costoAyudante|totalFinal|requiereAyudante|controlOperativo|observacionControl)/);
});

test("partial synchronization verifies every submitted canonical field", () => {
  assert.match(sync, /Object\.entries\(operation\.changes\)\.every/);
  assert.match(sync, /status !== "applied" && status !== "already_applied"/);
});

test("the administrative editor has no Entrega especial fallback", () => {
  assert.doesNotMatch(panel, /serviceType:g\.serviceType\|\|"Entrega especial"/);
  assert.match(panel, /buildGuideEditPatch\(editando,edicion\)/);
});
