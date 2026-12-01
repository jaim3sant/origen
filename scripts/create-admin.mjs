#!/usr/bin/env node
// Crea un administrador en la base, o le pone una contraseña nueva si ya existe
// (útil si se olvida la clave). La contraseña se pide por consola y no se muestra.
// Cambiar la contraseña cierra las sesiones abiertas de esa cuenta.
//
// Uso:
//   npm run admin:create -- --usuario mario --nombre "Mario Pérez"
//   npm run admin:create -- --usuario mario --url libsql://...   # base remota
import { fail, hashPassword, openDatabase, parseArgs, ask, usernameKey } from "./lib/common.mjs";

const args = parseArgs(["--usuario", "--nombre"]);

async function main() {
  const username = (args.option("--usuario") ?? await ask("Usuario: ")).trim();
  if (!/^[a-zA-Z0-9._@-]{3,80}$/.test(username)) fail("el usuario debe tener entre 3 y 80 caracteres: letras, números, punto, guion, guion bajo o @.");

  const { client, label } = openDatabase(args);
  const table = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'admin_accounts'");
  if (!table.rows.length) fail(`la base ${label} no tiene la tabla admin_accounts. Ejecuta antes: npm run db:migrate`);
  const existing = (await client.execute({ sql: "SELECT id, name, status FROM admin_accounts WHERE username_key = ?", args: [usernameKey(username)] })).rows[0];

  const name = (args.option("--nombre") ?? (existing ? String(existing.name) : await ask("Nombre completo: "))).trim();
  if (name.length < 2 || name.length > 120) fail("el nombre debe tener entre 2 y 120 caracteres.");

  console.log(`\nBase: ${label}`);
  console.log(existing ? `El usuario ${username} ya existe: se le asignará una contraseña nueva y quedará activo.` : `Se creará el administrador ${username} (${name}).`);
  const password = await ask("Contraseña (mínimo 10 caracteres): ", { hidden: true });
  if (password.length < 10 || password.length > 128 || !password.trim()) fail("la contraseña debe tener entre 10 y 128 caracteres.");
  if (await ask("Repite la contraseña: ", { hidden: true }) !== password) fail("las contraseñas no coinciden.");

  const hash = await hashPassword(password), now = Date.now(), revision = crypto.randomUUID();
  if (existing) {
    await client.execute({
      sql: "UPDATE admin_accounts SET name = ?, status = 'active', password_hash = ?, password_salt = ?, password_iterations = ?, session_revision = ?, updated_at = ? WHERE id = ?",
      args: [name, hash.passwordHash, hash.passwordSalt, hash.passwordIterations, revision, now, existing.id],
    });
    console.log(`\n✓ Contraseña actualizada para ${username}.`);
  } else {
    await client.execute({
      sql: "INSERT INTO admin_accounts (name, username, username_key, password_hash, password_salt, password_iterations, status, session_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
      args: [name, username, usernameKey(username), hash.passwordHash, hash.passwordSalt, hash.passwordIterations, revision, now, now],
    });
    console.log(`\n✓ Administrador ${username} creado. La clave de instalación (ORIGEN_ADMIN_PIN) ya no abre el panel.`);
  }
  client.close();
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
