import { drizzle } from "drizzle-orm/d1";
import { installRuntime } from "../lib/runtime";
import * as schema from "./schema";

declare global {
  // lib/runtime.ts installs a D1-compatible libSQL client (Turso in production,
  // local.db in development). Tests install their own in-memory database here.
  var __ORIGEN_DB__: D1Database | undefined;
}

export function getRawDb() {
  if (!globalThis.__ORIGEN_DB__) installRuntime();
  if (!globalThis.__ORIGEN_DB__) {
    throw new Error("Base de datos no configurada: define TURSO_DATABASE_URL y TURSO_AUTH_TOKEN.");
  }
  return globalThis.__ORIGEN_DB__;
}

export function getDb() {
  return drizzle(getRawDb(), { schema });
}
