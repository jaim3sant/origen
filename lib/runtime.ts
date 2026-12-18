import { createClient } from "@libsql/client";
import { createD1FromLibsql } from "../db/d1-libsql";
import { createLocalBucket, createR2Bucket } from "./proof-bucket";

// Reemplaza al Worker de Cloudflare: instala la base de datos, el almacenamiento
// de fotos y los secretos en las mismas variables globales que lee el código.
// Es idempotente; lo llaman instrumentation.ts, proxy.ts y db/index.ts.

const SECRETS = [
  "ADMIN_PIN",
  "SESSION_SECRET",
  "SHEETS_WEBHOOK_URL",
  "SHEETS_SECURITY_KEY",
  "V1_ROLLOUT_TOKEN",
  "REPAIR_TOKEN",
  "CLIENT_AUTH_SECRET",
  "DRIVER_PIN",
  "DRIVER_SESSION_SECRET",
  "SHEETS_GUIDE_TYPE",
  "SMTP2GO_API_KEY",
  "EMAIL_FROM",
  "EMAIL_REPLY_TO",
  "AGENDA_EMAILS",
] as const;

declare global {
  var __ORIGEN_RUNTIME_INSTALLED__: boolean | undefined;
}

const production = process.env.NODE_ENV === "production";

// La integración de Turso en Vercel crea TURSO_DATABASE_TURSO_AUTH_TOKEN (prefijo
// "TURSO_DATABASE"); en local y en los scripts se usa TURSO_AUTH_TOKEN.
export const tursoAuthToken = () => process.env.TURSO_AUTH_TOKEN || process.env.TURSO_DATABASE_TURSO_AUTH_TOKEN || undefined;

function createDatabase(): D1Database | undefined {
  const url = process.env.TURSO_DATABASE_URL || (production ? "" : "file:local.db");
  if (!url) return undefined;
  return createD1FromLibsql(createClient({ url, authToken: tursoAuthToken() }));
}

function createProofBucket(): R2Bucket | undefined {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
  if (R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME)
    return createR2Bucket({ accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET_NAME });
  if (process.env.LOCAL_BUCKET_DIR || !production) return createLocalBucket(process.env.LOCAL_BUCKET_DIR || ".local-bucket");
  return undefined;
}

export function installRuntime() {
  if (globalThis.__ORIGEN_RUNTIME_INSTALLED__) return;
  globalThis.__ORIGEN_RUNTIME_INSTALLED__ = true;
  globalThis.__ORIGEN_DB__ ??= createDatabase();
  globalThis.__ORIGEN_PROOF_BUCKET__ ??= createProofBucket();
  for (const name of SECRETS) {
    const global = globalThis as unknown as Record<string, string | undefined>;
    global[`__ORIGEN_${name}__`] ??= process.env[`ORIGEN_${name}`] || undefined;
  }
}
