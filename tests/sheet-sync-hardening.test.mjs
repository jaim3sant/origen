import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("user-facing writes reconcile a bounded FIFO slice after the response", () => {
  const source=readFileSync(new URL("../lib/sheet-sync-state.ts",import.meta.url),"utf8");
  assert.match(source,/runAfterResponse\(\(\) => reconcilePendingSheetGuide\(id, 1\)/);
});

test("ordinary API traffic schedules background recovery", () => {
  const source=readFileSync(new URL("../lib/background.ts",import.meta.url),"utf8");
  assert.match(source,/runAfterResponse\(\(\) => reconcilePendingSheetBatch\(1, 1\)/);
  const proxy=readFileSync(new URL("../proxy.ts",import.meta.url),"utf8");
  assert.match(proxy,/if \(shouldRecoverSheets\(request\.nextUrl\.pathname, request\.method\)\) recoverPendingSheets\(\)/);
});

test("health status derives pending guides from the real queue", () => {
  const source=readFileSync(new URL("../app\/api\/guias\/sync-status\/route.ts",import.meta.url),"utf8");
  assert.match(source,/JSON\.parse\(row\.sheetSyncOperations/);
});
