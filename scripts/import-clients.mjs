#!/usr/bin/env node
// Registra en la base (tabla client_accounts) las empresas clientes que antes se
// configuraban fuera de ella. Después pueden administrarse desde el panel como
// cualquier otra cuenta y ya no hacen falta las variables ORIGEN_CLIENT_CREDENTIALS*.
//
// Fuentes:
//   - un CSV con columnas usuario, empresa, clave (las claves se guardan con PBKDF2);
//   - --from-env: las variables ORIGEN_CLIENT_CREDENTIALS, _V2 y _V3 tal como están,
//     conservando sus hashes (los usuarios siguen entrando con la misma clave).
//
// Es idempotente: un usuario que ya existe en la base (aunque esté inactivo o
// eliminado) no se modifica.
//
// Uso:
//   npm run db:import-clients -- clientes.csv              # local.db o TURSO_DATABASE_URL de .env.local
//   npm run db:import-clients -- --from-env
//   npm run db:import-clients -- clientes.csv --dry-run    # solo muestra qué haría
import { readFile } from "node:fs/promises";
import { fail, hashPassword, openDatabase, parseArgs, parseCsv, usernameKey } from "./lib/common.mjs";

const args = parseArgs();

async function fromCsv(path) {
  const [header, ...rows] = parseCsv(await readFile(path, "utf8"));
  const columns = header?.map((h) => h.toLowerCase()) ?? [];
  const [iUser, iCompany, iPassword] = ["usuario", "empresa", "clave"].map((name) => columns.indexOf(name));
  if (iUser < 0 || iCompany < 0 || iPassword < 0) fail("el CSV debe tener las columnas: usuario, empresa, clave");
  const accounts = [];
  for (const [index, row] of rows.entries()) {
    const [username, company, password] = [row[iUser] ?? "", row[iCompany] ?? "", row[iPassword] ?? ""];
    if (!username || !company || !password) fail(`fila ${index + 2}: usuario, empresa y clave son obligatorios`);
    if (password.length < 8) fail(`fila ${index + 2}: la clave debe tener al menos 8 caracteres`);
    accounts.push({ username, company, algorithm: "pbkdf2", identity: null, ...await hashPassword(password) });
  }
  return accounts;
}

function fromEnv() {
  const parse = (name) => {
    const raw = process.env[name];
    if (!raw) return [];
    try { return JSON.parse(raw); } catch { fail(`${name} no es un JSON válido`); }
  };
  if (!process.env.ORIGEN_CLIENT_AUTH_SECRET && process.env.ORIGEN_CLIENT_CREDENTIALS)
    console.warn("Aviso: las cuentas de ORIGEN_CLIENT_CREDENTIALS dependen de ORIGEN_CLIENT_AUTH_SECRET; consérvalo igual en producción.");
  return [
    ...parse("ORIGEN_CLIENT_CREDENTIALS").map((c) => ({ username: c.username, company: c.company, algorithm: "hmac", identity: c.username, passwordHash: c.passwordHash, passwordSalt: "", passwordIterations: 0 })),
    ...["ORIGEN_CLIENT_CREDENTIALS_V2", "ORIGEN_CLIENT_CREDENTIALS_V3"].flatMap(parse).map((c) => ({ username: c.username, company: c.company, algorithm: "pbkdf2", identity: null, passwordHash: c.passwordHash, passwordSalt: c.passwordSalt, passwordIterations: c.passwordIterations })),
  ];
}

async function main() {
  const csv = args.positional[0];
  if (!csv && !args.flag("--from-env")) fail("indica un CSV (usuario;empresa;clave) o --from-env.");
  const accounts = [...(csv ? await fromCsv(csv) : []), ...(args.flag("--from-env") ? fromEnv() : [])];
  if (!accounts.length) fail("no se encontraron cuentas para importar.");

  const { client, label } = openDatabase(args);
  const table = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'client_accounts'");
  if (!table.rows.length) fail(`la base ${label} no tiene la tabla client_accounts. Importa primero la exportación.`);
  console.log(`Base: ${label}${args.flag("--dry-run") ? " (simulación, no se guarda nada)" : ""}\n`);

  const seen = new Set();
  let created = 0;
  for (const account of accounts) {
    const key = usernameKey(account.username);
    if (seen.has(key)) { console.log(`  · ${account.username}: repetido en la fuente, se usa el primero`); continue; }
    seen.add(key);
    const existing = await client.execute({ sql: "SELECT status FROM client_accounts WHERE username_key = ?", args: [key] });
    if (existing.rows.length) { console.log(`  · ${account.username}: ya está en la base (${existing.rows[0].status}), sin cambios`); continue; }
    const known = await client.execute({ sql: "SELECT name FROM companies WHERE lower(name) = lower(?) LIMIT 1", args: [account.company.trim()] });
    const company = known.rows[0]?.name ?? account.company.trim();
    if (!args.flag("--dry-run")) {
      const now = Date.now();
      await client.batch([
        { sql: "INSERT INTO companies (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING", args: [company, now] },
        {
          sql: "INSERT INTO client_accounts (username, username_key, company, password_hash, password_salt, password_iterations, password_algorithm, password_identity, status, session_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', '1', ?)",
          args: [account.username.trim(), key, company, account.passwordHash, account.passwordSalt, account.passwordIterations, account.algorithm, account.identity, now],
        },
      ], "write");
    }
    created++;
    console.log(`  ✓ ${account.username} → ${company}`);
  }
  console.log(`\n${created} cuenta(s) ${args.flag("--dry-run") ? "por crear" : "creada(s)"}.`);
  if (created && !args.flag("--dry-run")) console.log("Ya puedes quitar ORIGEN_CLIENT_CREDENTIALS, _V2 y _V3 de las variables de entorno.");
  client.close();
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
