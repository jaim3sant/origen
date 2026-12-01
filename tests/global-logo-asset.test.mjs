import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const views = [
  "app/page.tsx",
  "app/clientes/page.tsx",
  "app/panel/page.tsx",
  "app/choferes/page.tsx",
  "app/seguimiento/page.tsx",
];

test("all views use the shared transparent Origen logo", async () => {
  for (const view of views) {
    const source = await readFile(new URL(`../${view}`, import.meta.url), "utf8");
    assert.match(source, /\/brand\/origen-logo-transparent\.png/);
    assert.doesNotMatch(source, /origen-logo-cropped\.jpg/);
  }
});

test("the shared logo adapts to existing responsive containers", async () => {
  const styles = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(
    styles,
    /body img\[src="\/brand\/origen-logo-transparent\.png"\]\s*\{[^}]*max-width:\s*100%;[^}]*object-fit:\s*contain;/s,
  );
});
