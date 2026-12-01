import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("clients may confirm boxes once through the existing partial V1 update", () => {
  const route = read("app/api/clientes/guias/route.ts");
  assert.match(route, /current\.boxes !== 0/);
  assert.match(route, /operationType: "update"/);
  assert.match(route, /changes: \{ cajasSolicitadas: boxes \}/);
});

test("pending boxes block operational pickup transitions", () => {
  const message = "Cantidad de cajas pendiente. El cliente debe confirmar la cantidad antes de retirar esta guía.";
  assert.ok(read("app/api/agenda/route.ts").includes(message));
  assert.ok(read("app/api/guias/route.ts").includes(message));
});

test("pending-box alerts appear in panel, agenda, and driver views", () => {
  assert.equal(read("app/panel/page.tsx").match(/⚠ Cajas por confirmar/g)?.length, 2, "lista de guías y agenda");
  assert.match(read("app/choferes/page.tsx"), /⚠ Cajas por confirmar/);
  assert.match(read("app/clientes/page.tsx"), /Confirmar cantidad de cajas/);
});
