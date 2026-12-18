import { after } from "next/server";
import { reconcilePendingSheetBatch, reconcilePendingSheetGuide } from "./sheet-reconciliation";

// Trabajo posterior a la respuesta (antes ctx.waitUntil en el Worker de Cloudflare).
// Las pruebas instalan __ORIGEN_WAIT_UNTIL__ para observarlo fuera de Next.

declare global {
  var __ORIGEN_WAIT_UNTIL__: ((promise: Promise<unknown>) => void) | undefined;
}

export function runAfterResponse(task: () => Promise<unknown>) {
  const waitUntil = globalThis.__ORIGEN_WAIT_UNTIL__;
  if (waitUntil) waitUntil(task());
  else after(task);
}

// Account management is isolated from operational writes and Sheets retries.
const ACCESS_ONLY = ["/api/admin/rutas", "/api/choferes/rutas", "/api/registro", "/api/admin/registros", "/api/admin/clientes", "/api/admin/choferes", "/api/admin/administradores", "/api/clientes/session", "/api/empresas", "/api/admin/session", "/api/choferes/session", "/api/cron/agenda"];
const READ_ONLY_GUIDE_LISTS = ["/api/guias", "/api/agenda", "/api/guias/alerts", "/api/clientes/guias", "/api/comprobante"];

export function shouldRecoverSheets(pathname: string, method: string) {
  if (ACCESS_ONLY.includes(pathname)) return false;
  if (method === "GET" && READ_ONLY_GUIDE_LISTS.includes(pathname)) return false;
  return pathname.startsWith("/api/") && !pathname.startsWith("/api/seguimiento") && pathname !== "/api/guias/alerts";
}

export function recoverPendingSheets() {
  runAfterResponse(() => reconcilePendingSheetBatch(1, 1).catch((error) => {
    console.error(`Recuperación automática Sheets: ${error instanceof Error ? error.name : "error desconocido"}`);
  }));
}

export function syncCreatedGuides(guias: Array<{ codigo: string }>) {
  runAfterResponse(() => Promise.all(guias.map(g => {
    const id = Number(g.codigo.split("-").at(-1));
    return reconcilePendingSheetGuide(id, 1);
  })).catch(error => console.error(`Sincronización de solicitudes: ${error instanceof Error ? error.name : "error"}`)));
}
