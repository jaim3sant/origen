import { isAdmin, isRepairAuthorized } from "../../../../lib/admin-auth";
import { reconcilePendingSheetBatch } from "../../../../lib/sheet-reconciliation";

export async function POST(request: Request) {
  const repairAuthorized = isRepairAuthorized(request);
  if (!(await isAdmin(request)) && !repairAuthorized) return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  const origin = request.headers.get("origin");
  if (!repairAuthorized && (!origin || origin !== new URL(request.url).origin)) return Response.json({ error: "Origen no permitido" }, { status: 403 });
  // Process one guide per foreground request. This keeps the request alive long
  // enough to receive Apps Script's acknowledgement instead of relying on the
  // shorter background execution window. The panel repeats while work remains.
  const results = await reconcilePendingSheetBatch(1, 10);
  return Response.json({ ok: true, processedGuides: results.length, results });
}
