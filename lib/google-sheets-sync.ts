export type CanonicalSheetChanges = {
  fechaCreacion?: string | null;
  empresa?: string;
  puntoEntrega?: string;
  estado?: string;
  cajasSolicitadas?: number;
  tipoServicio?: string;
  tipoGuia?: string;
  motivoDevolucion?: string;
  destinoDevolucion?: string;
  cajasEntregadas?: number | null;
  fechaProgramada?: string | null;
  fechaEntregaReal?: string | null;
  notas?: string;
  enlaceSeguimiento?: string;
};

export type SheetSyncOperationV1 = {
  contractVersion: 1;
  operationId: string;
  operationType: "create" | "update";
  codigoGuia: string;
  changes: CanonicalSheetChanges;
  // Datos solo para el correo de aviso de Apps Script. No se escriben en Guias ni se
  // verifican: la dirección de entrega sigue fuera del contrato de la hoja.
  notification?: { direccionEntrega: string };
};

// Stored operations created before contract v1 must remain readable and unchanged.
export type LegacySheetSyncOperation = {
  codigoGuia: string;
  fechaCreacion?: Date | string | null;
  empresa?: string;
  puntoEntrega?: string;
  direccionEntrega?: string;
  estado?: string;
  cajasSolicitadas?: number;
  tipoServicio?: string;
  cajasEntregadas?: number | null;
  fechaProgramada?: Date | string | null;
  fechaConfirmacion?: Date | string | null;
  notas?: string;
  enlaceSeguimiento?: string;
};

export type SheetSyncOperation = SheetSyncOperationV1 | LegacySheetSyncOperation;
export type SheetSyncStatus = "applied" | "already_applied" | "rejected" | "failed";
export type SheetSyncErrorClass = "configuration" | "transport" | "http" | "invalid_response" | "verification" | "rejected";

export type SheetSyncReceipt = {
  success: boolean;
  operationId: string | null;
  status: SheetSyncStatus;
  verifiedValues: Record<string, unknown>;
  httpStatus: number | null;
  response: unknown;
  error?: string;
  errorClass?: SheetSyncErrorClass;
};

export function isRetryableSheetReceipt(receipt: SheetSyncReceipt) {
  if (receipt.errorClass === "transport") return true;
  if (receipt.errorClass === "http") return receipt.httpStatus === 408 || receipt.httpStatus === 429 || (receipt.httpStatus !== null && receipt.httpStatus >= 500);
  // Apps Script can occasionally return its healthy doGet payload after a POST
  // redirect. No operation was acknowledged, so the same idempotent operation
  // must remain queued and may be retried safely with the same operationId.
  if (receipt.error === "operation_id_no_coincide" && receipt.response && typeof receipt.response === "object") {
    const response = receipt.response as { service?: unknown; version?: unknown; status?: unknown };
    return typeof response.service === "string" && String(response.version) === "10" && response.status === "active";
  }
  return false;
}

export function canRecoverMaterializedCreate(operation: SheetSyncOperation, receipt: SheetSyncReceipt) {
  if (!isV1SheetOperation(operation) || operation.operationType !== "create" || receipt.status !== "rejected") return false;
  const message = `${receipt.error ?? ""} ${JSON.stringify(receipt.response ?? {})}`.toLowerCase();
  return message.includes("guía ya existe") || message.includes("guia ya existe");
}

export function materializedCreateRecovery(operation: SheetSyncOperationV1): SheetSyncOperationV1 {
  const { fechaCreacion: _immutableCreatedAt, ...mutableChanges } = operation.changes;
  return createSheetOperationV1({
    operationType: "update",
    codigoGuia: operation.codigoGuia,
    changes: mutableChanges,
  });
}

const SHEETS_TIMEOUT_MS = 90_000;

async function postFollowingAppsScriptRedirects(url: string, body: string) {
  let target = url;
  for (let redirects = 0; redirects < 5; redirects++) {
    const response = await fetch(target, { method: "POST", headers: { "content-type": "application/json" }, body, redirect: "manual", signal: AbortSignal.timeout(SHEETS_TIMEOUT_MS) });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    target = new URL(location, target).toString();
    // ContentService's final redirect contains the already-computed doPost
    // response and must be retrieved with GET. Redirects to another Apps Script
    // /exec URL must preserve POST or Apps Script invokes doGet instead.
    if (new URL(target).hostname.includes("googleusercontent.com")) {
      return fetch(target, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(SHEETS_TIMEOUT_MS) });
    }
  }
  throw new Error("demasiadas_redirecciones");
}

export function isV1SheetOperation(operation: SheetSyncOperation): operation is SheetSyncOperationV1 {
  return "contractVersion" in operation && operation.contractVersion === 1 && typeof operation.operationId === "string" && typeof operation.changes === "object";
}

export function createSheetOperationV1(args: {
  operationType: "create" | "update";
  codigoGuia: string;
  changes: CanonicalSheetChanges;
  operationId?: string;
  notification?: { direccionEntrega: string };
}): SheetSyncOperationV1 {
  return { contractVersion: 1, operationId: args.operationId ?? crypto.randomUUID(), operationType: args.operationType, codigoGuia: args.codigoGuia, changes: args.changes, ...(args.notification ? { notification: args.notification } : {}) };
}

export function parsePendingSheetOperations(value?: string | null): SheetSyncOperation[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is SheetSyncOperation => Boolean(item && typeof item === "object" && typeof (item as SheetSyncOperation).codigoGuia === "string"))
      : [];
  } catch { return []; }
}

declare global {
  var __ORIGEN_SHEETS_WEBHOOK_URL__: string | undefined;
  var __ORIGEN_SHEETS_SECURITY_KEY__: string | undefined;
  var __ORIGEN_SHEETS_GUIDE_TYPE__: string | undefined;
}

// El Apps Script confirma cada campo que recibe; si aún no conoce "tipoGuia", las
// guías quedarían sin sincronizar. Por eso se envía solo con ORIGEN_SHEETS_GUIDE_TYPE=1,
// una vez que el Sheet tiene la columna y el Apps Script la escribe y la confirma.
export function sheetsGuideTypeEnabled() {
  return ["1", "true", "si", "sí"].includes((globalThis.__ORIGEN_SHEETS_GUIDE_TYPE__ ?? "").trim().toLowerCase());
}

const DATE_FIELDS = new Set(["fechaCreacion", "fechaProgramada", "fechaEntregaReal"]);
const NUMBER_FIELDS = new Set(["cajasSolicitadas", "cajasEntregadas"]);

function comparable(field: string, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (DATE_FIELDS.has(field)) {
    if (value instanceof Date) return value.toISOString();
    if (typeof value !== "string") return Number.NaN;
    // V10 interprets contract datetimes without an offset in the Sheet timezone
    // (America/Guayaquil), while explicit offsets/Z already identify the instant.
    const source = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value) ? `${value}-05:00` : value;
    const timestamp = Date.parse(source);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : Number.NaN;
  }
  if (NUMBER_FIELDS.has(field)) {
    const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
    return Number.isFinite(numeric) ? numeric : Number.NaN;
  }
  return String(value);
}

export function verifiedValuesMatch(operation: SheetSyncOperationV1, verifiedValues: Record<string, unknown>) {
  return Object.entries(operation.changes).every(([field, expected]) =>
    Object.prototype.hasOwnProperty.call(verifiedValues, field) && Object.is(comparable(field, verifiedValues[field]), comparable(field, expected))
  );
}

function failedReceipt(args: Partial<SheetSyncReceipt> & Pick<SheetSyncReceipt, "status">): SheetSyncReceipt {
  return { success: false, operationId: args.operationId ?? null, status: args.status, verifiedValues: args.verifiedValues ?? {}, httpStatus: args.httpStatus ?? null, response: args.response ?? null, error: args.error, errorClass: args.errorClass };
}

export async function syncGuideToSheetWithReceipt(operation: SheetSyncOperation): Promise<SheetSyncReceipt> {
  const url = globalThis.__ORIGEN_SHEETS_WEBHOOK_URL__;
  const securityKey = globalThis.__ORIGEN_SHEETS_SECURITY_KEY__;
  const operationId = isV1SheetOperation(operation) ? operation.operationId : null;
  if (!url || !securityKey) return failedReceipt({ status: "failed", operationId, error: "configuracion_no_disponible", errorClass: "configuration" });

  try {
    const body = isV1SheetOperation(operation) ? { securityKey, operation } : { securityKey, guide: operation };
    const response = await postFollowingAppsScriptRedirects(url, JSON.stringify(body));
    let result: unknown = null;
    try { result = await response.json(); } catch { /* handled as invalid response */ }
    if (!response.ok) return failedReceipt({ status: "failed", operationId, httpStatus: response.status, response: result, error: `http_${response.status}`, errorClass: "http" });
    if (!result || typeof result !== "object") return failedReceipt({ status: "failed", operationId, httpStatus: response.status, response: result, error: "respuesta_no_json", errorClass: "invalid_response" });

    if (!isV1SheetOperation(operation)) {
      const legacy = result as { success?: boolean; verified?: boolean; updatedFields?: unknown; ignoredFields?: unknown; error?: string; message?: string };
      const updatedFields = Array.isArray(legacy.updatedFields) ? legacy.updatedFields.filter((field): field is string => typeof field === "string") : [];
      const ignoredFields = Array.isArray(legacy.ignoredFields) ? legacy.ignoredFields.filter((field): field is string => typeof field === "string") : [];
      // V10 intentionally treats these legacy metadata fields as immutable/non-canonical.
      // They may be reported in ignoredFields even when the row and every mutable field
      // were applied and verified successfully. Do not let them block the FIFO queue.
      const safelyIgnorableFields = new Set(["fechacreacion", "direccionentrega"]);
      const requiredFields = Object.keys(operation).filter((field) => field !== "codigoGuia");
      const normalizeField = (field: string) => field.toLowerCase().replace(/[^a-záéíóúñ0-9]/g, "");
      const normalizedUpdated = new Set(updatedFields.map(normalizeField));
      const normalizedIgnored = new Set(ignoredFields.map(normalizeField));
      const normalized = requiredFields.every((field) => {
        const key = normalizeField(field);
        return normalizedUpdated.has(key) || (safelyIgnorableFields.has(key) && normalizedIgnored.has(key));
      });
      const confirmsFields = normalized;
      if (legacy.success === true && legacy.verified === true && confirmsFields) return { success: true, operationId: null, status: "applied", verifiedValues: {}, httpStatus: response.status, response: result };
      return failedReceipt({ status: "rejected", operationId: null, httpStatus: response.status, response: result, error: legacy.error || legacy.message || "respuesta_legacy_rechazada", errorClass: "rejected" });
    }

    const canonical = result as { operationId?: unknown; status?: unknown; verifiedValues?: unknown; error?: unknown; message?: unknown };
    const status = canonical.status;
    const verifiedValues = canonical.verifiedValues && typeof canonical.verifiedValues === "object" && !Array.isArray(canonical.verifiedValues) ? canonical.verifiedValues as Record<string, unknown> : {};
    if (canonical.operationId !== operation.operationId) return failedReceipt({ status: "rejected", operationId, verifiedValues, httpStatus: response.status, response: result, error: "operation_id_no_coincide", errorClass: "invalid_response" });
    if (status !== "applied" && status !== "already_applied") return failedReceipt({ status: status === "rejected" ? "rejected" : "failed", operationId, verifiedValues, httpStatus: response.status, response: result, error: typeof canonical.error === "string" ? canonical.error : typeof canonical.message === "string" ? canonical.message : "estado_no_aceptado", errorClass: status === "rejected" ? "rejected" : "invalid_response" });
    if (!verifiedValuesMatch(operation, verifiedValues)) return failedReceipt({ status, operationId, verifiedValues, httpStatus: response.status, response: result, error: "verified_values_no_coinciden", errorClass: "verification" });
    return { success: true, operationId, status, verifiedValues, httpStatus: response.status, response: result };
  } catch (error) {
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return failedReceipt({ status: "failed", operationId, error: timeout ? "timeout_sin_confirmacion" : "error_de_red", errorClass: "transport" });
  }
}
