import { getRawDb } from "../db";

// Correos automáticos de la app (API HTTP de SMTP2Go). Sin ORIGEN_SMTP2GO_API_KEY no se envía nada:
// así funcionan el desarrollo local y las pruebas. Cada envío lleva una clave única
// en email_log para que el mismo aviso nunca salga dos veces.

declare global {
  var __ORIGEN_SMTP2GO_API_KEY__: string | undefined;
  var __ORIGEN_EMAIL_FROM__: string | undefined;
  var __ORIGEN_EMAIL_REPLY_TO__: string | undefined;
  var __ORIGEN_AGENDA_EMAILS__: string | undefined;
}

// Endpoint sin región; SMTP2Go enruta la petición a la región de la cuenta.
const SMTP2GO_URL = "https://api.smtp2go.com/v3/email/send";
const DEFAULT_FROM = "Origen Logistics <avisos@origenlogistics.com>";
// Un envío que quedó "sending" (la función se cortó a medias) se puede reintentar pasado este tiempo.
const STALE_SENDING_MS = 10 * 60 * 1000;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export class EmailListError extends Error {}

/** Lista de correos separada por comas, punto y coma o espacios; valida y quita repetidos. */
export function parseEmailList(value: unknown, max = 10): string[] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "string") throw new EmailListError("Revisa los correos de avisos.");
  const emails: string[] = [];
  for (const raw of value.split(/[\s,;]+/)) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    if (email.length > 254 || !EMAIL_RE.test(email)) throw new EmailListError(`El correo "${raw.trim()}" no es válido.`);
    if (!emails.includes(email)) emails.push(email);
  }
  if (emails.length > max) throw new EmailListError(`Indica como máximo ${max} correos.`);
  return emails;
}

export function emailConfigured() {
  return Boolean(globalThis.__ORIGEN_SMTP2GO_API_KEY__);
}

/** Correos de los socios que reciben la agenda del día siguiente. */
export function agendaRecipients() {
  try { return parseEmailList(globalThis.__ORIGEN_AGENDA_EMAILS__ ?? "", 20); }
  catch { console.error("ORIGEN_AGENDA_EMAILS tiene un correo inválido"); return []; }
}

export type EmailMessage = { to: string[]; subject: string; html: string; text: string };
export type EmailResult = "sent" | "already_sent" | "skipped" | "failed";

type Smtp2GoResponse = {
  data?: { succeeded?: number; failed?: number; failures?: unknown[]; email_id?: string; error?: string; error_code?: string };
};

async function deliver(message: EmailMessage) {
  const replyTo = parseEmailList(globalThis.__ORIGEN_EMAIL_REPLY_TO__ ?? "");
  // SMTP2Go no tiene clave de idempotencia: la deduplicación la hace email_log.
  const response = await fetch(SMTP2GO_URL, {
    method: "POST",
    headers: {
      "x-smtp2go-api-key": globalThis.__ORIGEN_SMTP2GO_API_KEY__ ?? "",
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: globalThis.__ORIGEN_EMAIL_FROM__ || DEFAULT_FROM,
      to: message.to,
      subject: message.subject,
      html_body: message.html,
      text_body: message.text,
      ...(replyTo.length ? { custom_headers: [{ header: "Reply-To", value: replyTo.join(", ") }] } : {}),
    }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await response.text();
  let body: Smtp2GoResponse = {};
  try { body = JSON.parse(raw) as Smtp2GoResponse; } catch { /* respuesta no JSON: se reporta abajo */ }
  const data = body.data ?? {};
  // SMTP2Go puede responder 200 con destinatarios rechazados: hay que mirar "failed".
  if (!response.ok || data.error || (data.failed ?? 0) > 0 || !data.email_id) {
    const detail = data.error
      ? `${data.error_code ?? "error"}: ${data.error}`
      : data.failures?.length ? JSON.stringify(data.failures) : raw;
    throw new Error(`SMTP2Go ${response.status}: ${String(detail).slice(0, 300)}`);
  }
}

/**
 * Envía un correo una sola vez por clave. Si un envío anterior falló, se puede
 * reintentar con la misma clave; si ya salió, no hace nada.
 */
export async function sendEmailOnce(
  key: string,
  kind: string,
  message: EmailMessage,
  guideId: number | null = null,
): Promise<EmailResult> {
  if (!emailConfigured() || !message.to.length) return "skipped";
  const db = getRawDb(), now = Date.now(), recipients = message.to.join(",");
  const claimed = await db.prepare(
    `INSERT INTO email_log (key, kind, guide_id, recipients, status, created_at) VALUES (?, ?, ?, ?, 'sending', ?)
     ON CONFLICT(key) DO UPDATE SET status = 'sending', recipients = excluded.recipients, created_at = excluded.created_at, error = NULL
     WHERE email_log.status = 'failed' OR (email_log.status = 'sending' AND email_log.created_at < ?)
     RETURNING key`,
  ).bind(key, kind, guideId, recipients, now, now - STALE_SENDING_MS).first();
  if (!claimed) return "already_sent";
  try {
    await deliver(message);
    await db.prepare("UPDATE email_log SET status = 'sent', sent_at = ? WHERE key = ?").bind(Date.now(), key).run();
    return "sent";
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Correo ${key}: ${detail}`);
    await db.prepare("UPDATE email_log SET status = 'failed', error = ? WHERE key = ?").bind(detail.slice(0, 500), key).run().catch(() => {});
    return "failed";
  }
}
