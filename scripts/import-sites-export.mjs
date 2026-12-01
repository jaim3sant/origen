#!/usr/bin/env node
// Carga datos_privados/exportacion_accesible.json (exportación parcial de ChatGPT
// Sites) en una base libSQL: por defecto local.db para desarrollo. Crea el esquema
// v103, inserta todas las filas, registra las migraciones de Drizzle como aplicadas
// y copia las fotos de comprobantes a la carpeta local de desarrollo.
//
// Los valores recortados por la exportación ("… [truncated for model]") solo
// existen en sheet_sync_observability (bitácora de diagnóstico, se reemplaza por
// "[]") y en el snapshot de auditoría de la guía 149 (se conserva tal cual).
//
// Después: npm run db:migrate, npm run db:import-clients y npm run admin:create.
//
// Uso:
//   node scripts/import-sites-export.mjs                 # crea local.db
//   node scripts/import-sites-export.mjs --force         # reemplaza local.db
//   TURSO_AUTH_TOKEN=... node scripts/import-sites-export.mjs --url libsql://... --remote
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cp, readFile, rm, stat } from "node:fs/promises";

const TRUNCATED = "… [truncated for model]";
const V103_MIGRATIONS = 21; // 0000-0020
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);

const exportPath = option("--export", "datos_privados/exportacion_accesible.json");
const schemaPath = option("--schema", "base_datos/esquema_v103.sql");
const photosPath = option("--photos", "datos_privados/fotos/delivery-proofs");
const bucketPath = option("--bucket", ".local-bucket");
const url = option("--url", "file:local.db");
const local = url.startsWith("file:");

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

async function exists(path) {
  try { await stat(path); return true; } catch { return false; }
}

async function main() {
  if (!local && !flag("--remote")) fail("para importar en una base remota agrega --remote (y revisa que esté vacía).");
  if (local) {
    const file = url.slice("file:".length);
    if (await exists(file)) {
      if (!flag("--force")) fail(`${file} ya existe. Usa --force para reemplazarla.`);
      for (const suffix of ["", "-wal", "-shm", "-journal"]) await rm(file + suffix, { force: true });
    }
  }

  const data = JSON.parse(await readFile(exportPath, "utf8"));
  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || process.env.TURSO_DATABASE_TURSO_AUTH_TOKEN || undefined });
  const existing = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'delivery_requests'");
  if (existing.rows.length) fail("la base de destino ya tiene tablas. Debe estar vacía.");

  await client.executeMultiple(await readFile(schemaPath, "utf8"));

  // Las claves foráneas se validan al confirmar, no en el orden en que vienen las tablas.
  const statements = ["PRAGMA defer_foreign_keys = ON"];
  let cleanedObservability = 0;
  for (const table of data.tables) {
    for (const row of table.rows) {
      const columns = Object.keys(row);
      const values = columns.map((column) => {
        const value = row[column];
        if (table.name === "delivery_requests" && column === "sheet_sync_observability" && typeof value === "string" && value.endsWith(TRUNCATED)) {
          cleanedObservability++;
          return "[]";
        }
        return value;
      });
      statements.push({
        sql: `INSERT INTO "${table.name}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        args: values,
      });
    }
  }

  // Registra como aplicadas las migraciones 0000-0020, que ya están en el esquema v103,
  // igual que drizzle-orm/migrator. Las posteriores se aplican con npm run db:migrate.
  const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
  const baseline = journal.entries.filter((entry) => entry.idx < V103_MIGRATIONS);
  statements.push("CREATE TABLE IF NOT EXISTS __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)");
  for (const entry of baseline) {
    const sql = await readFile(`drizzle/${entry.tag}.sql`, "utf8");
    statements.push({ sql: "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", args: [createHash("sha256").update(sql).digest("hex"), entry.when] });
  }
  await client.batch(statements, "write");

  console.log("Tabla                     exportadas  importadas");
  let mismatch = false;
  for (const table of data.tables) {
    const { rows } = await client.execute(`SELECT count(*) AS n FROM "${table.name}"`);
    const imported = Number(rows[0].n);
    if (imported !== table.row_count) mismatch = true;
    console.log(`${table.name.padEnd(26)}${String(table.row_count).padStart(10)}${String(imported).padStart(12)}${imported === table.row_count ? "" : "  ← DIFERENCIA"}`);
  }
  const sequence = await client.execute("SELECT name, seq FROM sqlite_sequence ORDER BY name");
  console.log(`\nContadores de ids: ${sequence.rows.map((r) => `${r.name}=${r.seq}`).join(", ")}`);
  console.log(`Bitácoras de Sheets recortadas reemplazadas por "[]": ${cleanedObservability}`);
  console.log(`Migraciones del esquema v103 registradas: ${baseline.length}. Falta: npm run db:migrate`);

  if (local && await exists(photosPath)) {
    await cp(photosPath, `${bucketPath}/delivery-proofs`, { recursive: true });
    console.log(`Fotos de comprobantes copiadas a ${bucketPath}/delivery-proofs`);
  }
  client.close();
  if (mismatch) fail("los conteos no coinciden.");
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
