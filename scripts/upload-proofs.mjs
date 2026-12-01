#!/usr/bin/env node
// Sube a R2 las fotos de comprobantes exportadas de Sites (datos_privados/fotos)
// que figuran en la tabla delivery_proofs. Comprueba el tamaño de cada archivo
// contra la base y omite las que ya están en el bucket. Seguro de repetir.
//
// Uso (con TURSO_* y R2_* de producción en .env.production.local):
//   node --env-file=.env.production.local scripts/upload-proofs.mjs
//   ... scripts/upload-proofs.mjs --dry-run
import { readFile, stat } from "node:fs/promises";
import { AwsClient } from "aws4fetch";
import { fail, openDatabase, parseArgs } from "./lib/common.mjs";

const args = parseArgs(["--photos"]);
const photosDir = args.option("--photos", "datos_privados/fotos");

async function main() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) fail("faltan las variables R2_*.");
  const s3 = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: "s3", region: "auto" });
  const base = `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${encodeURIComponent(R2_BUCKET_NAME)}`;
  const objectUrl = (key) => `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;

  const { client, label } = openDatabase(args);
  const { rows } = await client.execute("SELECT guide_id, object_key, mime_type, size_bytes FROM delivery_proofs ORDER BY guide_id");
  console.log(`Base: ${label} · bucket: ${R2_BUCKET_NAME} · ${rows.length} comprobante(s)${args.flag("--dry-run") ? " (simulación)" : ""}\n`);

  let uploaded = 0, present = 0, missing = 0;
  for (const row of rows) {
    const key = String(row.object_key), size = Number(row.size_bytes), path = `${photosDir}/${key}`;
    const head = await s3.fetch(objectUrl(key), { method: "HEAD" });
    if (head.ok && Number(head.headers.get("content-length")) === size) { present++; console.log(`  · ${key}: ya está en R2`); continue; }
    let local;
    try { local = await stat(path); } catch { missing++; console.log(`  ✗ ${key}: no está en ${photosDir}`); continue; }
    if (local.size !== size) fail(`${key}: el archivo mide ${local.size} bytes y la base dice ${size}.`);
    if (!args.flag("--dry-run")) {
      const put = await s3.fetch(objectUrl(key), { method: "PUT", body: await readFile(path), headers: { "content-type": String(row.mime_type) } });
      if (!put.ok) fail(`${key}: R2 respondió ${put.status}.`);
      const check = await s3.fetch(objectUrl(key), { method: "HEAD" });
      if (Number(check.headers.get("content-length")) !== size) fail(`${key}: el tamaño en R2 no coincide.`);
    }
    uploaded++;
    console.log(`  ✓ ${key} (${Math.round(size / 1024)} KB)`);
  }
  console.log(`\nSubidas: ${uploaded} · ya estaban: ${present} · sin archivo local: ${missing}`);
  client.close();
  if (missing) process.exit(1);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
