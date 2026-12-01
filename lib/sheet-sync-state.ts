import type { SheetSyncOperation } from "./google-sheets-sync";
import { runAfterResponse } from "./background";
import { appendPendingSheetOperationAtomically, reconcilePendingSheetGuide } from "./sheet-reconciliation";

export type SheetSyncOutcome = "queued" | "pending";

// Apps Script tarda entre 15 y 30 segundos por operación. La respuesta al usuario
// no lo espera: la operación ya quedó en la cola durable de la guía y se envía a
// Sheets después de responder. Si falla, la retoma el barrido de recuperación.
export function syncQueuedSheetGuideAfterResponse(id: number) {
  runAfterResponse(() => reconcilePendingSheetGuide(id, 1).catch((error) => {
    console.error(`Sincronización Sheets guía ${id}: ${error instanceof Error ? error.name : "error desconocido"}`);
  }));
}

export async function queueSheetOperation(args: { id: number; operation: SheetSyncOperation }): Promise<SheetSyncOutcome> {
  const appended = await appendPendingSheetOperationAtomically(args.id, JSON.stringify(args.operation));
  if (!appended) return "pending";
  syncQueuedSheetGuideAfterResponse(args.id);
  return "queued";
}
