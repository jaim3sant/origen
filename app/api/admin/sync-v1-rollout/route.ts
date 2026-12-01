import { eq } from "drizzle-orm";
import { getDb, getRawDb } from "../../../../db";
import { deliveryRequests } from "../../../../db/schema";
import { createSheetOperationV1, isV1SheetOperation, parsePendingSheetOperations, type CanonicalSheetChanges, type LegacySheetSyncOperation, type SheetSyncOperationV1 } from "../../../../lib/google-sheets-sync";
import { reconcilePendingSheetGuide } from "../../../../lib/sheet-reconciliation";

declare global { var __ORIGEN_V1_ROLLOUT_TOKEN__: string | undefined; }

const ALLOWED_LEGACY_FIELDS = new Set(["codigoGuia","fechaCreacion","empresa","puntoEntrega","direccionEntrega","estado","cajasSolicitadas","tipoServicio","cajasEntregadas","fechaProgramada","fechaConfirmacion","notas","enlaceSeguimiento"]);

function authorized(request: Request) {
  const expected = globalThis.__ORIGEN_V1_ROLLOUT_TOKEN__;
  const supplied = request.headers.get("x-origen-rollout-token");
  return Boolean(expected && supplied && supplied === expected);
}

async function stableOperationId(code: string, index: number, operation: LegacySheetSyncOperation) {
  const bytes = new TextEncoder().encode(`${code}:${index}:${JSON.stringify(operation)}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `legacy-v1-${code}-${index + 1}-${hash.slice(0, 20)}`;
}

async function convertLegacyQueue(code: string, raw: string, expectedLength: number) {
  const operations = parsePendingSheetOperations(raw);
  if (operations.length !== expectedLength || operations.some((operation) => "contractVersion" in operation || operation.codigoGuia !== code)) throw new Error(`${code}: cola legacy inesperada`);
  const converted: SheetSyncOperationV1[] = [];
  for (let index = 0; index < operations.length; index += 1) {
    const legacy = operations[index] as LegacySheetSyncOperation;
    const unknown = Object.keys(legacy).filter((field) => !ALLOWED_LEGACY_FIELDS.has(field));
    if (unknown.length) throw new Error(`${code}: campos legacy no reconocidos`);
    const changes: CanonicalSheetChanges = {};
    if (legacy.fechaCreacion !== undefined) changes.fechaCreacion = legacy.fechaCreacion instanceof Date ? legacy.fechaCreacion.toISOString() : legacy.fechaCreacion;
    if (legacy.empresa !== undefined) changes.empresa = legacy.empresa;
    if (legacy.puntoEntrega !== undefined) changes.puntoEntrega = legacy.puntoEntrega;
    if (legacy.estado !== undefined) changes.estado = legacy.estado;
    if (legacy.cajasSolicitadas !== undefined) changes.cajasSolicitadas = legacy.cajasSolicitadas;
    if (legacy.tipoServicio !== undefined) changes.tipoServicio = legacy.tipoServicio;
    if (legacy.cajasEntregadas !== undefined) changes.cajasEntregadas = legacy.cajasEntregadas;
    if (legacy.fechaProgramada !== undefined) changes.fechaProgramada = legacy.fechaProgramada instanceof Date ? legacy.fechaProgramada.toISOString() : legacy.fechaProgramada;
    if (legacy.fechaConfirmacion !== undefined) changes.fechaEntregaReal = legacy.fechaConfirmacion instanceof Date ? legacy.fechaConfirmacion.toISOString() : legacy.fechaConfirmacion;
    if (legacy.notas !== undefined) changes.notas = legacy.notas;
    if (legacy.enlaceSeguimiento !== undefined) changes.enlaceSeguimiento = legacy.enlaceSeguimiento;
    converted.push(createSheetOperationV1({
      operationId: await stableOperationId(code, index, legacy),
      operationType: legacy.fechaCreacion !== undefined || legacy.enlaceSeguimiento !== undefined ? "create" : "update",
      codigoGuia: code,
      changes,
    }));
  }
  return converted;
}

async function migrateAndReconcile(code: string, expectedLength: number) {
  const [guide] = await getDb().select({ id: deliveryRequests.id, operations: deliveryRequests.sheetSyncOperations }).from(deliveryRequests).where(eq(deliveryRequests.guideCode, code)).limit(1);
  if (!guide) throw new Error(`${code}: guía no encontrada`);
  const converted = await convertLegacyQueue(code, guide.operations, expectedLength);
  const result = await getRawDb().prepare(`UPDATE delivery_requests SET sheet_sync_operations = ? WHERE id = ? AND sheet_sync_operations = ?`)
    .bind(JSON.stringify(converted), guide.id, guide.operations).run();
  if ((result.meta.changes ?? 0) !== 1) throw new Error(`${code}: la cola cambió durante la migración`);
  const reconciliation = await reconcilePendingSheetGuide(guide.id, expectedLength);
  if (reconciliation.status !== "synced" || reconciliation.remaining !== 0 || reconciliation.processed !== expectedLength) throw new Error(`${code}: reconciliación incompleta`);
  return { code, converted, reconciliation };
}

async function validateEndToEnd() {
  const id = -20260917;
  const existing = await getRawDb().prepare(`SELECT guide_code, sheet_sync_operations FROM delivery_requests WHERE id = ?`).bind(id).first<{ guide_code: string; sheet_sync_operations: string }>();
  if (!existing) throw new Error("Operación de prueba pendiente no encontrada");
  const operations = parsePendingSheetOperations(existing.sheet_sync_operations);
  if (operations.length !== 1 || !("contractVersion" in operations[0]) || operations[0].contractVersion !== 1) throw new Error("Cola de prueba pendiente inesperada");
  const operation = operations[0] as SheetSyncOperationV1;
  const code = existing.guide_code;
  const reconciliation = await reconcilePendingSheetGuide(id, 1);
  if (reconciliation.status !== "synced" || reconciliation.processed !== 1 || reconciliation.remaining !== 0 || !["applied", "already_applied"].includes(reconciliation.receipt?.status ?? "")) throw new Error("Prueba end-to-end v1 fallida");
  await getRawDb().prepare(`DELETE FROM delivery_requests WHERE id = ? AND guide_code = ? AND sheet_sync_operations = '[]'`).bind(id, code).run();
  return { code, operation, reconciliation };
}

async function closeLegacyQueue110() {
  const code = "ORI-2026-000110";
  const row = await getRawDb().prepare(`
    SELECT id, guide_code, status, sheet_sync_operations, sheet_sync_observability
    FROM delivery_requests WHERE guide_code = ?
  `).bind(code).first<{ id: number; guide_code: string; status: string; sheet_sync_operations: string; sheet_sync_observability: string }>();
  if (!row || row.guide_code !== code || row.status !== "Confirmada") throw new Error(`${code}: estado D1 inesperado`);

  const operations = parsePendingSheetOperations(row.sheet_sync_operations);
  if (operations.length !== 2 || operations.some((operation) => !isV1SheetOperation(operation))) throw new Error(`${code}: cola v1 inesperada`);
  const [createOperation, updateOperation] = operations as SheetSyncOperationV1[];
  if (createOperation.operationType !== "create" || createOperation.codigoGuia !== code || createOperation.changes.estado !== "Solicitada") throw new Error(`${code}: primera operación inesperada`);
  if (updateOperation.operationType !== "update" || updateOperation.codigoGuia !== code || updateOperation.changes.estado !== "Confirmada") throw new Error(`${code}: segunda operación inesperada`);

  const observations = JSON.parse(row.sheet_sync_observability || "[]") as Array<Record<string, unknown>>;
  const historicalReceipt = observations.find((item) => {
    const response = item.response as Record<string, unknown> | undefined;
    return item.operationId === createOperation.operationId
      && item.codigoGuia === code
      && item.status === "rejected"
      && response?.codigoGuia === code
      && typeof response.error === "string"
      && response.error.includes("La guía ya existe en Guias");
  });
  if (!historicalReceipt) throw new Error(`${code}: no existe confirmación válida del efecto histórico create`);

  const remainingQueue = JSON.stringify([updateOperation]);
  const acknowledged = await getRawDb().prepare(`
    UPDATE delivery_requests
    SET sheet_sync_operations = ?, sheet_sync_pending = 1
    WHERE id = ? AND guide_code = ? AND status = 'Confirmada' AND sheet_sync_operations = ?
  `).bind(remainingQueue, row.id, code, row.sheet_sync_operations).run();
  if ((acknowledged.meta.changes ?? 0) !== 1) throw new Error(`${code}: la cola cambió durante el reconocimiento histórico`);

  const reconciliation = await reconcilePendingSheetGuide(row.id, 1);
  if (reconciliation.status !== "synced" || reconciliation.processed !== 1 || reconciliation.remaining !== 0 || reconciliation.receipt?.success !== true || reconciliation.receipt.operationId !== updateOperation.operationId || reconciliation.receipt.verifiedValues.estado !== "Confirmada") throw new Error(`${code}: actualización Confirmada no verificada`);

  const final = await getRawDb().prepare(`SELECT status, sheet_sync_pending, sheet_sync_operations FROM delivery_requests WHERE id = ? AND guide_code = ?`)
    .bind(row.id, code).first<{ status: string; sheet_sync_pending: number; sheet_sync_operations: string }>();
  if (!final || final.status !== "Confirmada" || final.sheet_sync_pending !== 0 || parsePendingSheetOperations(final.sheet_sync_operations).length !== 0) throw new Error(`${code}: estado final inválido`);
  return { d1: final.status, sheets: reconciliation.receipt.verifiedValues.estado, processed: [createOperation.operationId, updateOperation.operationId], pending: 0 };
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  try {
    const body = await request.json() as { action?: string };
    if (body.action === "close-legacy-110") return Response.json({ ok: true, result: await closeLegacyQueue110() });
    if (body.action === "validate") return Response.json({ ok: true, validation: await validateEndToEnd() });
    if (body.action === "migrate-and-reconcile") {
      const result098 = await migrateAndReconcile("ORI-2026-000098", 1);
      const result110 = await migrateAndReconcile("ORI-2026-000110", 2);
      return Response.json({ ok: true, result098, result110 });
    }
    return Response.json({ error: "Acción inválida" }, { status: 400 });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "Fallo de rollout" }, { status: 500 });
  }
}
