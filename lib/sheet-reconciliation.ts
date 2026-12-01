import { eq } from "drizzle-orm";
import { getDb, getRawDb } from "../db";
import { deliveryRequests } from "../db/schema";
import { canRecoverMaterializedCreate, isRetryableSheetReceipt, isV1SheetOperation, parsePendingSheetOperations, syncGuideToSheetWithReceipt, type SheetSyncOperation, type SheetSyncReceipt } from "./google-sheets-sync";

const LOCK_LEASE_MS = 90_000;
const OBSERVABILITY_HISTORY_LIMIT = 20;

export type SheetSyncObservation = {
  operationId: string | null;
  codigoGuia: string;
  attempt: number;
  attemptedAt: string;
  payload: SheetSyncOperation;
  httpStatus: number | null;
  status: string;
  verified: boolean;
  response: unknown;
  error: string | null;
  errorClass: string | null;
  retryable: boolean;
};

export type GuideReconciliationResult = {
  status: "synced" | "pending" | "busy" | "not_found";
  processed: number;
  remaining: number;
  receipt?: SheetSyncReceipt;
};

function parseObservability(value?: string | null): SheetSyncObservation[] {
  try {
    const parsed = JSON.parse(value || "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is SheetSyncObservation => Boolean(item && typeof item === "object")) : [];
  } catch { return []; }
}

function hasMaterializedCreateEvidence(value?: string | null) {
  return parseObservability(value).some((item) => {
    const message = `${item.error ?? ""} ${JSON.stringify(item.response ?? {})}`.toLowerCase();
    return message.includes("guía ya existe") || message.includes("guia ya existe");
  });
}

function isObsoleteCreateRecovery(operation: SheetSyncOperation) {
  return isV1SheetOperation(operation) && operation.operationType === "update"
    && "empresa" in operation.changes && "puntoEntrega" in operation.changes && "enlaceSeguimiento" in operation.changes;
}

function boundedResponse(response: unknown): unknown {
  try {
    const json = JSON.stringify(response);
    return json.length <= 8000 ? response : { truncated: true, preview: json.slice(0, 8000) };
  } catch { return { unserializable: true }; }
}

function appendObservation(value: string | null, operation: SheetSyncOperation, receipt: SheetSyncReceipt) {
  const history = parseObservability(value);
  const operationId = isV1SheetOperation(operation) ? operation.operationId : null;
  const previousAttempts = history.filter((item) => item.operationId === operationId && item.codigoGuia === operation.codigoGuia).length;
  history.push({
    operationId,
    codigoGuia: operation.codigoGuia,
    attempt: previousAttempts + 1,
    attemptedAt: new Date().toISOString(),
    payload: operation,
    httpStatus: receipt.httpStatus,
    status: receipt.status,
    verified: receipt.success,
    response: boundedResponse(receipt.response),
    error: receipt.error ?? null,
    errorClass: receipt.errorClass ?? null,
    retryable: isRetryableSheetReceipt(receipt),
  });
  return JSON.stringify(history.slice(-OBSERVABILITY_HISTORY_LIMIT));
}

async function acquireGuideLock(id: number, token: string) {
  const now = Date.now();
  const result = await getRawDb().prepare(`
    UPDATE delivery_requests
    SET sheet_sync_lock_token = ?, sheet_sync_lock_until = ?
    WHERE id = ?
      AND (sheet_sync_lock_token IS NULL OR sheet_sync_lock_until IS NULL OR sheet_sync_lock_until < ?)
  `).bind(token, now + LOCK_LEASE_MS, id, now).run();
  return (result.meta.changes ?? 0) === 1;
}

async function renewGuideLock(id: number, token: string) {
  const result = await getRawDb().prepare(`UPDATE delivery_requests SET sheet_sync_lock_until = ? WHERE id = ? AND sheet_sync_lock_token = ?`)
    .bind(Date.now() + LOCK_LEASE_MS, id, token).run();
  return (result.meta.changes ?? 0) === 1;
}

async function releaseGuideLock(id: number, token: string) {
  await getRawDb().prepare(`UPDATE delivery_requests SET sheet_sync_lock_token = NULL, sheet_sync_lock_until = NULL WHERE id = ? AND sheet_sync_lock_token = ?`)
    .bind(id, token).run();
}

export async function appendPendingSheetOperationAtomically(id: number, operationJson: string) {
  const result = await getRawDb().prepare(`
    UPDATE delivery_requests
    SET sheet_sync_operations = json_insert(CASE WHEN json_valid(sheet_sync_operations) THEN sheet_sync_operations ELSE '[]' END, '$[#]', json(?)),
        sheet_sync_pending = 1
    WHERE id = ?
  `).bind(operationJson, id).run();
  return (result.meta.changes ?? 0) === 1;
}

export async function reconcilePendingSheetGuide(id: number, maxOperations = Number.POSITIVE_INFINITY): Promise<GuideReconciliationResult> {
  const token = crypto.randomUUID();
  if (!await acquireGuideLock(id, token)) return { status: "busy", processed: 0, remaining: 0 };

  let processed = 0;
  try {
    while (true) {
      const [guide] = await getDb().select({
        sheetSyncOperations: deliveryRequests.sheetSyncOperations,
        sheetSyncObservability: deliveryRequests.sheetSyncObservability,
        deliveredAt: deliveryRequests.deliveredAt,
        scheduledAt: deliveryRequests.scheduledAt,
      }).from(deliveryRequests).where(eq(deliveryRequests.id, id)).limit(1);

      if (!guide) return { status: "not_found", processed, remaining: 0 };
      const operations = parsePendingSheetOperations(guide.sheetSyncOperations);
      if (!operations.length) {
        await getRawDb().prepare(`UPDATE delivery_requests SET sheet_sync_pending = 0, sheet_sync_attempts = 0, sheet_sync_operations = '[]' WHERE id = ? AND sheet_sync_lock_token = ?`).bind(id, token).run();
        return { status: "synced", processed, remaining: 0 };
      }
      if (processed >= maxOperations) return { status: "pending", processed, remaining: operations.length };
      if (!await renewGuideLock(id, token)) return { status: "busy", processed, remaining: operations.length };

      const operation = operations[0];
      // Legacy-only compatibility. Never persist this normalization back into the queue.
      if (!isV1SheetOperation(operation)) {
        if (operation.estado === "Entregada" && !operation.fechaConfirmacion && guide.deliveredAt) operation.fechaConfirmacion = guide.deliveredAt;
        if (operation.estado && !operation.fechaProgramada && guide.scheduledAt) operation.fechaProgramada = guide.scheduledAt;
      }
      const receipt = await syncGuideToSheetWithReceipt(operation);
      const observability = appendObservation(guide.sheetSyncObservability, operation, receipt);

      if (!receipt.success) {
        if ((canRecoverMaterializedCreate(operation, receipt) && isV1SheetOperation(operation))
          || (isObsoleteCreateRecovery(operation) && hasMaterializedCreateEvidence(guide.sheetSyncObservability))) {
          // Apps Script already created the row before returning an inconsistent
          // verification. The following FIFO update carries the authoritative
          // current state, so discard only the materialized create/recovery head.
          const recoveredQueue = JSON.stringify(operations.slice(1));
          const replaced = await getRawDb().prepare(`
            UPDATE delivery_requests
            SET sheet_sync_operations = ?, sheet_sync_attempts = 0,
                sheet_last_attempt_at = ?, sheet_sync_pending = 1, sheet_sync_observability = ?
            WHERE id = ? AND sheet_sync_lock_token = ? AND sheet_sync_operations = ?
          `).bind(recoveredQueue, Date.now(), observability, id, token, guide.sheetSyncOperations).run();
          if ((replaced.meta.changes ?? 0) !== 1) return { status: "busy", processed, remaining: operations.length, receipt };
          continue;
        }
        await getRawDb().prepare(`
          UPDATE delivery_requests
          SET sheet_sync_attempts = sheet_sync_attempts + 1,
              sheet_last_attempt_at = ?, sheet_sync_pending = 1, sheet_sync_observability = ?
          WHERE id = ? AND sheet_sync_lock_token = ?
        `).bind(Date.now(), observability, id, token).run();
        return { status: "pending", processed, remaining: operations.length, receipt };
      }

      const removed = await getRawDb().prepare(`
        UPDATE delivery_requests
        SET sheet_sync_operations = json_remove(sheet_sync_operations, '$[0]'),
            sheet_sync_pending = CASE WHEN json_array_length(json_remove(sheet_sync_operations, '$[0]')) = 0 THEN 0 ELSE 1 END,
            sheet_sync_attempts = 0,
            sheet_last_attempt_at = ?, sheet_sync_observability = ?
        WHERE id = ? AND sheet_sync_lock_token = ?
      `).bind(Date.now(), observability, id, token).run();
      if ((removed.meta.changes ?? 0) !== 1) return { status: "busy", processed, remaining: operations.length };
      processed += 1;
      if (processed >= maxOperations) {
        const remaining = Math.max(0, operations.length - 1);
        return { status: remaining === 0 ? "synced" : "pending", processed, remaining, receipt };
      }
    }
  } finally { await releaseGuideLock(id, token); }
}

export async function repairSheetSyncFlags() {
  const result = await getRawDb().prepare(`
    UPDATE delivery_requests
    SET sheet_sync_pending = CASE
      WHEN json_valid(sheet_sync_operations) AND json_array_length(sheet_sync_operations) > 0 THEN 1
      ELSE 0
    END,
    sheet_sync_operations = CASE WHEN json_valid(sheet_sync_operations) THEN sheet_sync_operations ELSE '[]' END,
    sheet_sync_attempts = CASE
      WHEN json_valid(sheet_sync_operations) AND json_array_length(sheet_sync_operations) > 0 THEN sheet_sync_attempts
      ELSE 0
    END
    WHERE sheet_sync_pending != CASE
      WHEN json_valid(sheet_sync_operations) AND json_array_length(sheet_sync_operations) > 0 THEN 1
      ELSE 0
    END OR NOT json_valid(sheet_sync_operations)
      OR (json_valid(sheet_sync_operations) AND json_array_length(sheet_sync_operations) = 0 AND sheet_sync_attempts != 0)
  `).run();
  return result.meta.changes ?? 0;
}

export async function reconcilePendingSheetBatch(maxGuides = 1, maxOperationsPerGuide = 1) {
  await repairSheetSyncFlags();
  const rows = await getRawDb().prepare(`
    SELECT id FROM delivery_requests
    WHERE json_valid(sheet_sync_operations)
      AND json_array_length(sheet_sync_operations) > 0
      AND (sheet_sync_lock_token IS NULL OR sheet_sync_lock_until IS NULL OR sheet_sync_lock_until < ?)
    ORDER BY CASE WHEN sheet_last_attempt_at IS NULL THEN 0 ELSE 1 END, sheet_last_attempt_at ASC, id ASC
    LIMIT ?
  `).bind(Date.now(), maxGuides).all<{ id: number }>();
  const results: GuideReconciliationResult[] = [];
  for (const row of rows.results) results.push(await reconcilePendingSheetGuide(row.id, maxOperationsPerGuide));
  return results;
}
