// Utilidades compartidas por los scripts de mantenimiento (Node, fuera de Next.js).
import { createClient } from "@libsql/client";

// Debe coincidir con lib/client-auth.ts (hashClientPassword). Cloudflare Workers no
// aceptaba más de 100000 iteraciones; se mantiene para que todos los hashes sean iguales.
export const PASSWORD_ITERATIONS = 100_000;
const encoder = new TextEncoder();

export function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

// valueOptions: opciones que llevan un valor a continuación (por ejemplo "--url").
export function parseArgs(valueOptions = [], argv = process.argv.slice(2)) {
  const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback; };
  const flag = (name) => argv.includes(name);
  const takesValue = new Set(["--url", ...valueOptions]);
  const positional = argv.filter((a, i) => !a.startsWith("--") && !takesValue.has(argv[i - 1]));
  return { option, flag, positional };
}

// Base de destino: --url, o TURSO_DATABASE_URL (cargada de .env.local), o local.db.
export function openDatabase(args) {
  const url = args.option("--url", process.env.TURSO_DATABASE_URL || "file:local.db");
  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || process.env.TURSO_DATABASE_TURSO_AUTH_TOKEN || undefined });
  return { client, url, label: url.startsWith("file:") ? url.slice(5) : url.replace(/^(libsql|https?):\/\//, "").split("/")[0] };
}

export const usernameKey = (value) => value.trim().toLocaleLowerCase("es");

export function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, key, 256);
  return { passwordHash: bytesToHex(new Uint8Array(bits)), passwordSalt: bytesToHex(salt), passwordIterations: PASSWORD_ITERATIONS };
}

// CSV mínimo con comillas dobles; detecta "," o ";" (Excel en español usa ";").
export function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes(";") ? ";" : ",";
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((v) => v.trim())).filter((r) => r.some(Boolean));
}

// Pide un valor por consola; con hidden no muestra lo que se escribe.
export async function ask(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY) fail("este paso necesita una terminal interactiva.");
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let value = "";
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === "\u0003") { process.stdout.write("\n"); process.exit(130); }
        if (char === "\r" || char === "\n") {
          process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (char === "\u007f" || char === "\b") {
          if (value) { value = value.slice(0, -1); if (!hidden) process.stdout.write("\b \b"); }
        } else {
          value += char;
          process.stdout.write(hidden ? "•" : char);
        }
      }
    };
    process.stdin.on("data", onData);
  });
}
