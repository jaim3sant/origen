import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { adminCookie, seedAdmin, DELIVERY_LOCATION_SQL } from './helpers/sessions.mjs';
const { default: worker } = await import('./helpers/app.mjs');
const { parseEmailList } = await import('../lib/email.ts');
const { tomorrowInEcuador, agendaEmail } = await import('../lib/guide-emails.ts');

// Correos al cliente (confirmación y sin disponibilidad) y agenda diaria de los socios.
const sqlite = new DatabaseSync(':memory:');
seedAdmin(sqlite);
sqlite.exec(`CREATE TABLE routing_state(id INTEGER PRIMARY KEY,revision TEXT NOT NULL,data TEXT NOT NULL);
 CREATE TABLE driver_access_settings(id INTEGER PRIMARY KEY,legacy_enabled INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE guide_deletion_audit(guide_code TEXT PRIMARY KEY);
 CREATE TABLE companies(id INTEGER PRIMARY KEY, name TEXT UNIQUE, created_at INTEGER);
 CREATE TABLE delivery_requests (
 id INTEGER PRIMARY KEY, creation_key TEXT, creation_fingerprint TEXT, guide_code TEXT, tracking_token TEXT,
 company TEXT, delivery_point TEXT, delivery_address TEXT, boxes INTEGER, boxes_delivered INTEGER,
 scheduled_at TEXT, notes TEXT, service_type TEXT, creation_source TEXT, status TEXT, delivered_at INTEGER,
 created_at INTEGER, updated_at INTEGER, sheet_sync_pending INTEGER DEFAULT 0, sheet_sync_attempts INTEGER DEFAULT 0,
 sheet_last_attempt_at INTEGER, sheet_sync_operations TEXT DEFAULT '[]', sheet_sync_observability TEXT DEFAULT '[]',
 sheet_sync_lock_token TEXT, sheet_sync_lock_until INTEGER);`);
sqlite.exec(DELIVERY_LOCATION_SQL);
// La migración real: crea email_log y agrega companies.notification_email.
sqlite.exec(readFileSync(new URL('../drizzle/0028_email_notifications.sql', import.meta.url), 'utf8').replaceAll('--> statement-breakpoint', ''));
sqlite.prepare("INSERT INTO companies(name,created_at,notification_email) VALUES ('Con Correo',1,'logistica@cliente.test, jefe@cliente.test'),('Sin Correo',1,'')").run();
const insert = sqlite.prepare(`INSERT INTO delivery_requests(id,company,delivery_point,delivery_address,boxes,scheduled_at,notes,status,tracking_token,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,1)`);
for (const [id, company, status, scheduledAt] of [
  [1, 'Con Correo', 'Solicitada', '2026-10-14T08:00'],
  [2, 'Con Correo', 'Solicitada', '2026-10-14T09:00'],
  [3, 'Sin Correo', 'Solicitada', '2026-10-14T10:00'],
  [4, 'Con Correo', 'Entregada', '2026-10-14T11:00'],
  [5, 'Con Correo', 'Solicitada', '2026-10-15T07:00'],
  [6, 'Sin Correo', 'Cancelada', '2026-10-15T08:00'],
  [7, 'Con Correo', 'Confirmada', '2026-10-15T09:00'],
]) insert.run(id, company, `Destino ${id}`, `Calle ${id}`, 3, scheduledAt, '', status, `tok${id}`);

function prepared(sql, args = []) {
  return { bind(...values) { return prepared(sql, values); }, async first() { return sqlite.prepare(sql).get(...args) ?? null; }, async all() { return { results: sqlite.prepare(sql).all(...args) }; }, async raw() { const stmt = sqlite.prepare(sql); stmt.setReturnArrays(true); return stmt.all(...args); }, async run() { const r = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; } };
}
const background = [];
const baseEnv = { DB: { prepare: prepared, batch: async (list) => Promise.all(list.map(s => s.run())) }, ASSETS: { fetch: async () => new Response('', { status: 404 }) }, ORIGEN_SESSION_SECRET: 'mail-admin', ORIGEN_DRIVER_SESSION_SECRET: 'mail-driver', ORIGEN_SMTP2GO_API_KEY: 'api-test', ORIGEN_EMAIL_FROM: 'Origen <avisos@origen.test>', ORIGEN_EMAIL_REPLY_TO: 'operaciones@origen.test', ORIGEN_AGENDA_EMAILS: 'socio1@origen.test, socio2@origen.test;socio3@origen.test' };
let env = baseEnv;
const ctx = { waitUntil(p) { background.push(p); }, passThroughOnException() {} };
const settle = async () => { while (background.length) await background.shift(); };

// SMTP2Go simulado: registra cada envío y puede fallar a propósito.
// mode: 'ok' | 'http500' | 'rejected' (SMTP2Go responde 200 pero con failed: 1).
const sent = [];
let smtpMode = 'ok';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) === 'https://api.smtp2go.com/v3/email/send') {
    if (smtpMode === 'http500') return Response.json({ request_id: 'r', data: { error_code: 'E_ApiResponseCodes.INTERNAL', error: 'fallo' } }, { status: 500 });
    if (smtpMode === 'rejected') return Response.json({ request_id: 'r', data: { succeeded: 0, failed: 1, failures: ['destinatario rechazado'] } });
    const body = JSON.parse(init.body);
    sent.push({ ...body, from: body.sender, html: body.html_body, text: body.text_body, apiKey: init.headers['x-smtp2go-api-key'] });
    return Response.json({ request_id: 'r', data: { succeeded: body.to.length, failed: 0, failures: [], email_id: `email-${sent.length}` } });
  }
  return realFetch(url, init);
};
test.after(() => { globalThis.fetch = realFetch; });

const admin = (body) => worker.fetch(new Request('http://localhost/api/guias', { method: 'PATCH', headers: { cookie: adminCookie('mail-admin'), 'content-type': 'application/json' }, body: JSON.stringify(body) }), env, ctx);
const driver = (body) => worker.fetch(new Request('http://localhost/api/agenda', { method: 'PATCH', headers: { cookie: 'origen_driver=mail-driver', 'content-type': 'application/json' }, body: JSON.stringify(body) }), env, ctx);
const cron = (query = '', auth = 'Bearer cron-test') => worker.fetch(new Request(`https://app.origen.test/api/cron/agenda${query}`, { headers: auth ? { authorization: auth } : {} }), env, ctx);

test('email lists accept commas, semicolons and spaces, and reject invalid addresses', () => {
  assert.deepEqual(parseEmailList(' A@x.com, b@x.com;a@x.com  c@x.com '), ['a@x.com', 'b@x.com', 'c@x.com']);
  assert.deepEqual(parseEmailList(''), []);
  assert.throws(() => parseEmailList('a@x.com, no-es-correo'), /no es válido/);
});

test('the driver confirming a guide emails the client once, with the guide details and tracking link', async () => {
  sent.length = 0;
  const r = await driver({ id: 1, nextStatus: 'Confirmada' });
  assert.equal(r.status, 200);
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['logistica@cliente.test', 'jefe@cliente.test']);
  assert.equal(sent[0].from, 'Origen <avisos@origen.test>');
  assert.equal(sent[0].apiKey, 'api-test');
  assert.deepEqual(sent[0].custom_headers, [{ header: 'Reply-To', value: 'operaciones@origen.test' }]);
  assert.match(sent[0].subject, /^Confirmación de tu guía #\S+ \| Origen Logistics$/);
  assert.match(sent[0].text, /^Hola, .+:\n\n¡Tu guía ha sido confirmada!/);
  assert.match(sent[0].text, /Hemos agendado tu servicio para la fecha y el horario solicitados/);
  assert.match(sent[0].text, /Gracias por confiar en nosotros\.\n\nEquipo Origen Logistics\nLa última milla bien hecha\./);
  assert.match(sent[0].text, /Destino 1/);
  assert.match(sent[0].text, /http:\/\/localhost\/seguimiento\?token=tok1/);
  assert.equal(sqlite.prepare("SELECT status FROM email_log WHERE key='guia:1:confirmada'").get().status, 'sent');
  // Volver a Solicitada y confirmar de nuevo desde el panel no repite el correo.
  assert.equal((await admin({ id: 1, status: 'Solicitada' })).status, 200);
  assert.equal((await admin({ id: 1, status: 'Confirmada' })).status, 200);
  await settle();
  assert.equal(sent.length, 1);
});

test('marking a guide without availability needs no reason and emails the client the approved text', async () => {
  sent.length = 0;
  const notesBefore = sqlite.prepare('SELECT notes FROM delivery_requests WHERE id=2').get().notes;
  const r = await admin({ id: 2, status: 'Sin disponibilidad' });
  assert.equal(r.status, 200);
  const { guia } = await r.json();
  assert.equal(guia.status, 'Sin disponibilidad');
  assert.equal(guia.notes, notesBefore);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /^Actualización de tu guía #\S+ \| Origen Logistics$/);
  assert.match(sent[0].text, /^Hola, .+:/);
  assert.match(sent[0].text, /no contamos con disponibilidad para atender tu guía en el horario solicitado/);
  assert.match(sent[0].html, /La última milla bien hecha\./);
  // El detalle de la guía va antes del aviso del equipo comercial.
  const detail = sent[0].text.indexOf('Detalle de la guía'), sales = sent[0].text.indexOf('Nuestro equipo comercial se pondrá en contacto contigo');
  assert.ok(detail > 0 && sales > detail);
  assert.ok(sent[0].html.indexOf('Detalle de la guía') < sent[0].html.indexOf('Nuestro equipo comercial'));
});

test('only requested or confirmed guides can be marked without availability', async () => {
  assert.equal((await admin({ id: 4, status: 'Sin disponibilidad' })).status, 409);
  assert.equal(sqlite.prepare('SELECT status FROM delivery_requests WHERE id=4').get().status, 'Entregada');
});

test('companies without a notification email get no client email', async () => {
  sent.length = 0;
  assert.equal((await admin({ id: 3, status: 'Confirmada' })).status, 200);
  await settle();
  assert.equal(sent.length, 0);
});

test('without an SMTP2Go key nothing is sent and status changes still work', async () => {
  sent.length = 0;
  env = { ...baseEnv, ORIGEN_SMTP2GO_API_KEY: undefined };
  try {
    assert.equal((await admin({ id: 5, status: 'Confirmada' })).status, 200);
    await settle();
    assert.equal(sent.length, 0);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM email_log WHERE guide_id=5").get().n, 0);
  } finally { env = baseEnv; }
});

test('a failed send is recorded and retried by the next attempt', async () => {
  sent.length = 0;
  sqlite.prepare("UPDATE delivery_requests SET status='Solicitada' WHERE id=5").run();
  for (const mode of ['http500', 'rejected']) {
    smtpMode = mode;
    try {
      assert.equal((await admin({ id: 5, status: 'Confirmada' })).status, 200);
      await settle();
    } finally { smtpMode = 'ok'; }
    const row = sqlite.prepare("SELECT status, error FROM email_log WHERE key='guia:5:confirmada'").get();
    assert.equal(row.status, 'failed');
    assert.match(row.error, mode === 'rejected' ? /destinatario rechazado/ : /SMTP2Go 500/);
    sqlite.prepare("UPDATE delivery_requests SET status='Solicitada' WHERE id=5").run();
  }
  sqlite.prepare("UPDATE delivery_requests SET status='Solicitada' WHERE id=5").run();
  assert.equal((await admin({ id: 5, status: 'Confirmada' })).status, 200);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sqlite.prepare("SELECT status FROM email_log WHERE key='guia:5:confirmada'").get().status, 'sent');
});

test('the daily agenda cron requires the Vercel secret', async () => {
  process.env.CRON_SECRET = 'cron-test';
  assert.equal((await cron('', '')).status, 401);
  assert.equal((await cron('', 'Bearer otro')).status, 401);
  assert.equal((await cron('?fecha=2026-13-40')).status, 400);
});

test('the agenda email goes to the partners once per date, without cancelled or unavailable guides', async () => {
  process.env.CRON_SECRET = 'cron-test';
  sent.length = 0;
  let r = await cron('?fecha=2026-10-15');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { fecha: '2026-10-15', result: 'sent', guides: 2 });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['socio1@origen.test', 'socio2@origen.test', 'socio3@origen.test']);
  assert.equal(sqlite.prepare("SELECT status FROM email_log WHERE key='agenda:2026-10-15'").get().status, 'sent');
  assert.match(sent[0].subject, /2 guías/);
  assert.match(sent[0].text, /Destino 5/);
  assert.match(sent[0].text, /Destino 7/);
  assert.doesNotMatch(sent[0].text, /Destino 6/);
  assert.match(sent[0].html, /https:\/\/app\.origen\.test\/panel/);
  r = await cron('?fecha=2026-10-15');
  assert.equal((await r.json()).result, 'already_sent');
  assert.equal(sent.length, 1);
  // Un día sin guías también se envía, para que los socios sepan que no hay entregas.
  r = await cron('?fecha=2026-10-20');
  assert.deepEqual(await r.json(), { fecha: '2026-10-20', result: 'sent', guides: 0 });
  assert.match(sent[1].text, /No hay guías programadas/);
});

test('tomorrow is computed in Ecuador time and the agenda subject names the day', () => {
  // 21:00 en Ecuador del 18 de diciembre = 02:00 UTC del 19.
  assert.equal(tomorrowInEcuador(Date.parse('2026-12-19T02:00:00Z')), '2026-12-19');
  assert.equal(tomorrowInEcuador(Date.parse('2026-12-18T21:00:00-05:00')), '2026-12-19');
  assert.match(agendaEmail('2026-12-19', [], 'https://x.test').subject, /^Agenda Sábado, 19 de diciembre de 2026 - 0 guías$/);
});
