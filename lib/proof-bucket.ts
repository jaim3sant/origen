import { AwsClient } from "aws4fetch";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

// Almacenamiento de las fotos de comprobantes con la interfaz de R2 que usa
// lib/delivery-proof.ts. En Vercel se usa el R2 del cliente por su API S3; en
// desarrollo, sin credenciales de R2, una carpeta local.

export function createR2Bucket(config: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }): R2Bucket {
  const client = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: "s3", region: "auto" });
  const base = `https://${config.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(config.bucket)}`;
  const url = (key: string) => `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
  return {
    async put(key, value, options) {
      const body = value instanceof ArrayBuffer ? value : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
      const headers = options?.httpMetadata?.contentType ? { "content-type": options.httpMetadata.contentType } : undefined;
      // Se firma aparte y se envía el cuerpo como ArrayBuffer: client.fetch manda un Request
      // clonado cuyo cuerpo es un stream, y en Vercel sale sin Content-Length (R2 responde 411).
      const signed = await client.sign(url(key), { method: "PUT", body, headers });
      const response = await fetch(signed.url, { method: "PUT", headers: signed.headers, body });
      // El código de error de R2 (SignatureDoesNotMatch, AccessDenied…) dice qué credencial o permiso falla.
      if (!response.ok) throw new Error(`R2 put ${response.status} ${(await response.text().catch(() => "")).match(/<Code>([^<]+)<\/Code>/)?.[1] ?? ""}`);
    },
    async get(key) {
      const response = await client.fetch(url(key));
      if (response.status === 404) return null;
      if (!response.ok || !response.body) throw new Error(`R2 get ${response.status}`);
      return { body: response.body };
    },
    async delete(key) {
      const response = await client.fetch(url(key), { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error(`R2 delete ${response.status}`);
    },
  };
}

export function createLocalBucket(directory: string): R2Bucket {
  const root = resolve(directory);
  const path = (key: string) => {
    const file = resolve(root, key);
    if (!file.startsWith(root + sep)) throw new Error("Clave de objeto inválida");
    return file;
  };
  return {
    async put(key, value) {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), bytes);
    },
    async get(key) {
      try { return { body: new Response(await readFile(path(key))).body! }; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    },
    async delete(key) {
      await rm(path(key), { force: true });
    },
  };
}
