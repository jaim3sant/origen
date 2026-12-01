#!/usr/bin/env node
// Cambia el usuario de ingreso de cuentas de clientes sin tocar su empresa,
// sus guías ni su contraseña. Cierra las sesiones abiertas de esas cuentas.
// Sin --apply solo muestra lo que haría. Es seguro repetirlo: una cuenta que
// ya tiene el usuario nuevo se informa y se omite.
//
// Con --csv comprueba, sin mostrarlas, que las claves de ese archivo sigan
// abriendo cada cuenta renombrada.
//
// Uso (con TURSO_* de producción en .env.production.local):
//   node --env-file=.env.production.local scripts/rename-client-usernames.mjs "Wipala Snacks=wipalasnacks" "Backer=backer"
//   ... --apply --csv clientes.csv
import { readFile } from "node:fs/promises";
import { bytesToHex, fail, openDatabase, parseArgs, parseCsv, usernameKey } from "./lib/common.mjs";

const args = parseArgs(["--csv"]);
const USERNAME = /^[a-z0-9._@-]{3,80}$/;

async function pbkdf2(password, saltHex, iterations) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256)));
}

async function main() {
  const pairs = args.positional.map((p) => {
    const i = p.indexOf("=");
    if (i < 1) fail(`"${p}" no tiene el formato "usuario actual=usuario nuevo".`);
    return { from: p.slice(0, i).trim(), to: p.slice(i + 1).trim() };
  });
  if (!pairs.length) fail('indica al menos un cambio: "usuario actual=usuario nuevo".');
  const apply = args.flag("--apply");
  const { client, label } = openDatabase(args);
  console.log(`Base: ${label}${apply ? "" : " (simulación: agrega --apply para guardar)"}\n`);

  const statements = [], renamed = [];
  for (const { from, to } of pairs) {
    if (!USERNAME.test(to)) fail(`"${to}": usa de 3 a 80 caracteres en minúscula, sin espacios (letras, números, punto, guion, guion bajo o @).`);
    const read = (u) => client.execute({ sql: "SELECT id, username, company, status, password_algorithm, password_identity FROM client_accounts WHERE username_key = ? AND status != 'deleted'", args: [usernameKey(u)] });
    const [current] = (await read(from)).rows, [taken] = (await read(to)).rows;
    const done = (!current && taken) || current?.username === to ? (taken ?? current) : null;
    if (done) { console.log(`  · ${to}: ya estaba renombrado (${done.company})`); renamed.push({ from, to }); continue; }
    if (!current) { console.log(`  · ${from}: no existe en esta base, se omite`); continue; }
    if (taken && taken.id !== current.id) fail(`"${to}" ya lo usa otra cuenta (${taken.company}).`);
    // Las claves antiguas con HMAC dependen del usuario: se fija el original para que sigan funcionando.
    const identity = current.password_algorithm === "hmac" ? (current.password_identity ?? current.username) : current.password_identity;
    statements.push({
      sql: "UPDATE client_accounts SET username = ?, username_key = ?, password_identity = ?, session_revision = ? WHERE id = ? AND username_key = ?",
      args: [to, usernameKey(to), identity, crypto.randomUUID(), current.id, usernameKey(from)],
    });
    statements.push({ sql: "UPDATE client_registrations SET approved_username = ? WHERE approved_username = ?", args: [to, current.username] });
    renamed.push({ from, to });
    console.log(`  ${apply ? "✓" : "→"} ${current.username} → ${to} (${current.company}${current.status === "active" ? "" : `, ${current.status}`})`);
  }
  if (apply && statements.length) await client.batch(statements, "write");

  const csvPath = args.option("--csv");
  if (csvPath) {
    const [header, ...rows] = parseCsv(await readFile(csvPath, "utf8"));
    const [iUser, iPassword] = ["usuario", "clave"].map((c) => header.map((h) => h.toLowerCase()).indexOf(c));
    console.log(`\nComprobación de claves con ${csvPath}:`);
    for (const { from, to } of renamed) {
      const row = rows.find((r) => [usernameKey(from), usernameKey(to)].includes(usernameKey(r[iUser] ?? "")));
      if (!row) { console.log(`  · ${to}: no está en el CSV`); continue; }
      const [acc] = (await client.execute({ sql: "SELECT password_hash, password_salt, password_iterations, password_algorithm FROM client_accounts WHERE username_key IN (?, ?) AND status != 'deleted'", args: [usernameKey(to), usernameKey(from)] })).rows;
      const ok = acc?.password_algorithm === "pbkdf2" && (await pbkdf2(row[iPassword], acc.password_salt, Number(acc.password_iterations))) === acc.password_hash;
      console.log(`  ${ok ? "✓" : "✗"} ${to}: ${ok ? "la clave del CSV abre la cuenta" : "la clave del CSV NO coincide"}`);
    }
  }
  client.close();
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
