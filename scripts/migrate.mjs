#!/usr/bin/env node
// Aplica las migraciones pendientes de drizzle/ a la base: local.db en desarrollo o
// TURSO_DATABASE_URL (de .env.local o del entorno). Seguro de repetir.
//
// Uso:
//   npm run db:migrate
//   npm run db:migrate -- --url libsql://...      # con TURSO_AUTH_TOKEN en el entorno
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { fail, openDatabase, parseArgs } from "./lib/common.mjs";

async function main() {
  const { client, label } = openDatabase(parseArgs());
  const tables = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'delivery_requests'");
  if (!tables.rows.length) fail(`la base ${label} está vacía. Importa primero la exportación (npm run db:import-export).`);
  const count = async () => Number((await client.execute("SELECT count(*) AS n FROM __drizzle_migrations")).rows[0].n);
  const before = await count();
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  const after = await count();
  console.log(`Base: ${label}. Migraciones aplicadas ahora: ${after - before} (total ${after}).`);
  client.close();
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
