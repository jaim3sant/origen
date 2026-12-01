import { desc } from "drizzle-orm";
import { getDb } from "../../../../db";
import { deliveryRequests } from "../../../../db/schema";
import { isAdmin } from "../../../../lib/admin-auth";

type SheetAudit = {
  timestamp?: string;
  duplicatesRemoved?: number;
  missingSchedule?: string[];
  healthy?: boolean;
};

export async function GET(request: Request) {
  if (!(await isAdmin(request))) {
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  }

  try {
    const rows = await getDb().select({
      guideCode: deliveryRequests.guideCode,
      sheetSyncPending: deliveryRequests.sheetSyncPending,
      sheetSyncAttempts: deliveryRequests.sheetSyncAttempts,
      sheetLastAttemptAt: deliveryRequests.sheetLastAttemptAt,
      sheetSyncOperations: deliveryRequests.sheetSyncOperations,
    }).from(deliveryRequests).orderBy(desc(deliveryRequests.sheetLastAttemptAt));

    const pending = rows.filter((row) => {
      try { return JSON.parse(row.sheetSyncOperations || "[]").length > 0; } catch { return true; }
    });
    const lastAttemptAt = rows.find((row) => row.sheetLastAttemptAt)?.sheetLastAttemptAt ?? null;
    let audit: SheetAudit | null = null;
    let auditReachable = false;
    const webhookUrl = globalThis.__ORIGEN_SHEETS_WEBHOOK_URL__;

    if (webhookUrl) {
      try {
        const response = await fetch(webhookUrl, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) {
          const result = await response.json() as { success?: boolean; lastAudit?: SheetAudit | null };
          auditReachable = result.success === true;
          audit = result.lastAudit ?? null;
        }
      } catch {
        auditReachable = false;
      }
    }

    const state = !auditReachable ? "offline" : pending.length === 0 ? "ok" : "warning";
    return Response.json({
      state,
      pendingCount: pending.length,
      pendingGuides: pending.slice(0, 5).map((row) => row.guideCode).filter(Boolean),
      lastAttemptAt,
      auditReachable,
      audit,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "No se pudo consultar la sincronización" }, { status: 500 });
  }
}
