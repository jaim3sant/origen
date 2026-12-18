import { getRawDb } from "../db";
import { runAfterResponse } from "./background";
import { normalizeDeliveryStatus } from "./delivery-statuses";
import { agendaRecipients, emailConfigured, parseEmailList, sendEmailOnce, type EmailMessage } from "./email";
import { guideTypeLabel, guideTypeLabels, RETURN_REASON_LABELS } from "./guide-types";

// Correos al cliente cuando su guía se confirma o queda sin disponibilidad, y la
// agenda del día siguiente para los socios.

export const UNAVAILABLE_STATUS = "Sin disponibilidad";

export type EmailGuide = {
  id: number;
  guideCode: string | null;
  trackingToken?: string | null;
  company: string;
  deliveryPoint: string;
  deliveryAddress: string;
  boxes: number;
  scheduledAt: string;
  status: string;
  guideType?: string | null;
  returnReason?: string | null;
  returnDestination?: string | null;
  notes?: string;
};

const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// scheduledAt es la hora local de Ecuador sin zona ("2026-12-19T09:00").
export function formatScheduledDate(date: string) {
  const day = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  const text = day.toLocaleDateString("es-EC", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export const formatScheduled = (scheduledAt: string) => `${formatScheduledDate(scheduledAt)}, ${scheduledAt.slice(11, 16)}`;

function layout(origin: string, title: string, intro: string, body: string, heading = true) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title></head>
<body style="margin:0;padding:0;background:#f5f3ee;font-family:Arial,Helvetica,sans-serif;color:#151e30">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0e1b34;padding:16px 28px"><img src="${escape(origin)}/brand/origen-logo-transparent.png" alt="Origen Logistics" width="68" height="64" style="display:block;width:68px;height:64px;border:0"></td></tr>
<tr><td style="padding:28px">
${heading ? `<h1 style="margin:0 0 10px;font-size:22px;color:#0e1b34">${escape(title)}</h1>` : ""}
<p style="margin:0 0 20px;font-size:15px;line-height:1.5">${intro}</p>
${body}
</td></tr>
<tr><td style="padding:16px 28px;background:#edf2e8;font-size:12px;color:#687181">Origen Logistics · Este es un aviso automático.</td></tr>
</table></td></tr></table></body></html>`;
}

function detailRows(rows: Array<[string, string]>) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin:0 0 20px">${rows
    .map(([label, value]) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #dfe1dc;color:#687181;width:42%;vertical-align:top">${escape(label)}</td><td style="padding:8px 0;border-bottom:1px solid #dfe1dc;font-weight:bold;vertical-align:top">${escape(value)}</td></tr>`)
    .join("")}</table>`;
}

function guideRows(guide: EmailGuide): Array<[string, string]> {
  const labels = guideTypeLabels(guide.guideType);
  const rows: Array<[string, string]> = [
    ["Guía", guide.guideCode ?? `#${guide.id}`],
    ["Tipo", guideTypeLabel(guide.guideType)],
  ];
  if (guide.guideType === "Devolución" && guide.returnReason)
    rows.push(["Motivo de devolución", RETURN_REASON_LABELS[guide.returnReason] ?? guide.returnReason]);
  rows.push([labels.point, guide.deliveryPoint]);
  if (guide.deliveryAddress) rows.push([labels.address, guide.deliveryAddress]);
  rows.push([labels.date, formatScheduled(guide.scheduledAt)]);
  rows.push(["Cajas", guide.boxes > 0 ? String(guide.boxes) : "Por confirmar"]);
  return rows;
}

const trackingUrl = (origin: string, guide: EmailGuide) =>
  guide.trackingToken ? `${origin}/seguimiento?token=${encodeURIComponent(guide.trackingToken)}` : "";

function button(url: string, label: string) {
  return url ? `<p style="margin:0 0 8px"><a href="${escape(url)}" style="display:inline-block;background:#0e1b34;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px">${escape(label)}</a></p>` : "";
}

// Piezas comunes de los correos al cliente (textos aprobados por el cliente).
const PARAGRAPH = "margin:0 0 16px;font-size:15px;line-height:1.5";
const paragraphsHtml = (list: string[]) => list.map((text) => `<p style="${PARAGRAPH}">${escape(text)}</p>`).join("");
const detailHtml = (guide: EmailGuide) =>
  `<p style="margin:4px 0 6px;font-size:12px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#687181">Detalle de la guía</p>`
  + detailRows(guideRows(guide));
const detailText = (guide: EmailGuide) => ["Detalle de la guía", ...guideRows(guide).map(([label, value]) => `${label}: ${value}`), ""];
const SIGNATURE_HTML = `<p style="margin:24px 0 0;font-size:15px;line-height:1.5"><b>Equipo Origen Logistics</b><br><i style="color:#687181">La última milla bien hecha.</i></p>`;
const SIGNATURE_TEXT = ["Equipo Origen Logistics", "La última milla bien hecha."];
const asText = (list: string[]) => list.flatMap((text) => [text, ""]);
const guideNumber = (guide: EmailGuide) => guide.guideCode ?? String(guide.id);

export function confirmationEmail(guide: EmailGuide, origin: string): Omit<EmailMessage, "to"> {
  const subject = `Confirmación de tu guía #${guideNumber(guide)} | Origen Logistics`, url = trackingUrl(origin, guide);
  const scheduled = "Hemos agendado tu servicio para la fecha y el horario solicitados. Nuestro equipo se encargará de que todo llegue a su destino.";
  const follow = "Podrás seguir el estado de tu guía a través de nuestra plataforma.";
  const thanks = "Gracias por confiar en nosotros.";
  const body = `<p style="margin:0 0 16px;font-size:18px;line-height:1.4;font-weight:bold;color:#0e1b34">¡Tu guía ha sido confirmada!</p>`
    + paragraphsHtml([scheduled])
    + detailHtml(guide)
    + paragraphsHtml([follow])
    + (url ? `<div style="margin:0 0 16px">${button(url, "Ver el estado de mi guía")}</div>` : "")
    + paragraphsHtml([thanks])
    + SIGNATURE_HTML;
  return {
    subject,
    html: layout(origin, subject, `Hola, <b>${escape(guide.company)}</b>:`, body, false),
    text: [
      `Hola, ${guide.company}:`, "",
      ...asText(["¡Tu guía ha sido confirmada!", scheduled]),
      ...detailText(guide),
      follow, ...(url ? [url] : []), "",
      ...asText([thanks]),
      ...SIGNATURE_TEXT,
    ].join("\n"),
  };
}

// El detalle de la guía va antes del aviso de comercial para que el cliente sepa de qué pedido se trata.
export function unavailableEmail(guide: EmailGuide, origin: string): Omit<EmailMessage, "to"> {
  const subject = `Actualización de tu guía #${guideNumber(guide)} | Origen Logistics`;
  const before = [
    "Gracias por confiar en Origen.",
    "En esta ocasión, no contamos con disponibilidad para atender tu guía en el horario solicitado.",
  ];
  const after = [
    "Nuestro equipo comercial se pondrá en contacto contigo para revisar posibles alternativas y encontrar una solución que se ajuste a tus necesidades.",
    "Gracias por tu comprensión.",
  ];
  return {
    subject,
    html: layout(origin, subject, `Hola, <b>${escape(guide.company)}</b>:`, paragraphsHtml(before) + detailHtml(guide) + paragraphsHtml(after) + SIGNATURE_HTML, false),
    text: [`Hola, ${guide.company}:`, "", ...asText(before), ...detailText(guide), ...asText(after), ...SIGNATURE_TEXT].join("\n"),
  };
}

async function companyRecipients(company: string) {
  const row = await getRawDb().prepare("SELECT notification_email FROM companies WHERE lower(name) = lower(?) LIMIT 1").bind(company).first<{ notification_email: string }>();
  try { return parseEmailList(row?.notification_email ?? ""); } catch { return []; }
}

/**
 * Tras un cambio de estado, avisa al cliente si su guía pasó a Confirmada o a Sin
 * disponibilidad. Se ejecuta después de responder y nunca hace fallar el cambio.
 */
export function notifyClientStatusChange(guide: EmailGuide, previousStatus: string, origin: string) {
  const status = normalizeDeliveryStatus(guide.status);
  if (status === normalizeDeliveryStatus(previousStatus) || !emailConfigured()) return;
  if (status !== "Confirmada" && status !== UNAVAILABLE_STATUS) return;
  runAfterResponse(async () => {
    try {
      const to = await companyRecipients(guide.company);
      if (!to.length) return;
      if (status === "Confirmada")
        await sendEmailOnce(`guia:${guide.id}:confirmada`, "confirmada", { to, ...confirmationEmail(guide, origin) }, guide.id);
      else
        await sendEmailOnce(`guia:${guide.id}:sin-disponibilidad`, "sin-disponibilidad", { to, ...unavailableEmail(guide, origin) }, guide.id);
    } catch (error) {
      console.error(`Aviso al cliente de la guía ${guide.id}: ${error instanceof Error ? error.message : "error"}`);
    }
  });
}

// ----- Agenda del día siguiente -----

// Fecha de mañana en Ecuador (UTC-5 todo el año).
export function tomorrowInEcuador(now = Date.now()) {
  const d = new Date(now - 5 * 60 * 60 * 1000);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const AGENDA_EXCLUDED = ["Cancelada", "Rechazada", "Eliminada", UNAVAILABLE_STATUS];

export async function agendaGuides(date: string) {
  const next = new Date(`${date}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const { results } = await getRawDb().prepare(
    `SELECT id, guide_code AS guideCode, company, delivery_point AS deliveryPoint, delivery_address AS deliveryAddress,
            boxes, scheduled_at AS scheduledAt, status, guide_type AS guideType, return_reason AS returnReason,
            return_destination AS returnDestination, notes
       FROM delivery_requests
      WHERE scheduled_at >= ? AND scheduled_at < ? AND status NOT IN (${AGENDA_EXCLUDED.map(() => "?").join(",")})
      ORDER BY scheduled_at, company, id`,
  ).bind(date, next.toISOString().slice(0, 10), ...AGENDA_EXCLUDED).all<EmailGuide>();
  return results.map((g) => ({ ...g, status: normalizeDeliveryStatus(g.status) }));
}

export function agendaEmail(date: string, guides: EmailGuide[], origin: string): Omit<EmailMessage, "to"> {
  const day = formatScheduledDate(date);
  const boxes = guides.reduce((sum, g) => sum + Number(g.boxes || 0), 0);
  const companies = new Map<string, number>();
  for (const g of guides) companies.set(g.company, (companies.get(g.company) ?? 0) + 1);
  const pending = guides.filter((g) => g.status === "Solicitada").length;
  const summary = guides.length
    ? `<b>${guides.length}</b> ${guides.length === 1 ? "guía" : "guías"} · <b>${boxes}</b> ${boxes === 1 ? "caja" : "cajas"} · <b>${companies.size}</b> ${companies.size === 1 ? "empresa" : "empresas"}${pending ? ` · <b style="color:#b5541c">${pending} sin confirmar</b>` : ""}`
    : "No hay guías programadas para este día.";
  const cell = "padding:8px 6px;border-bottom:1px solid #dfe1dc;vertical-align:top;font-size:13px";
  const table = guides.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px">
<tr style="background:#0e1b34;color:#ffffff;font-size:12px;text-align:left"><th style="padding:8px 6px">Hora</th><th style="padding:8px 6px">Empresa</th><th style="padding:8px 6px">Destino</th><th style="padding:8px 6px">Cajas</th><th style="padding:8px 6px">Estado</th></tr>
${guides.map((g) => `<tr><td style="${cell};font-weight:bold;white-space:nowrap">${escape(g.scheduledAt.slice(11, 16))}</td><td style="${cell}">${escape(g.company)}<br><span style="color:#687181;font-size:12px">${escape(g.guideCode ?? "")} · ${escape(guideTypeLabel(g.guideType))}</span></td><td style="${cell}"><b>${escape(g.deliveryPoint)}</b>${g.deliveryAddress ? `<br><span style="color:#687181;font-size:12px">${escape(g.deliveryAddress)}</span>` : ""}</td><td style="${cell};text-align:center">${g.boxes > 0 ? g.boxes : "—"}</td><td style="${cell};white-space:nowrap">${escape(g.status)}</td></tr>`).join("\n")}
</table>`
    : "";
  const byCompany = companies.size
    ? `<p style="margin:0 0 8px;font-size:13px;color:#687181">${[...companies].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es")).map(([name, count]) => `${escape(name)}: ${count}`).join(" · ")}</p>`
    : "";
  return {
    subject: `Agenda ${day} - ${guides.length} ${guides.length === 1 ? "guía" : "guías"}`,
    html: layout(origin, `Agenda de mañana`, `${escape(day)}<br>${summary}`, table + byCompany + button(`${origin}/panel`, "Abrir el panel")),
    text: [
      `Agenda de ${day}`,
      guides.length ? `${guides.length} guías · ${boxes} cajas · ${companies.size} empresas${pending ? ` · ${pending} sin confirmar` : ""}` : "No hay guías programadas para este día.",
      "",
      ...guides.map((g) => `${g.scheduledAt.slice(11, 16)}  ${g.company} → ${g.deliveryPoint}${g.deliveryAddress ? ` (${g.deliveryAddress})` : ""} · ${g.boxes > 0 ? `${g.boxes} cajas` : "cajas por confirmar"} · ${g.status} · ${g.guideCode ?? ""}`),
      "", `Panel: ${origin}/panel`,
    ].join("\n"),
  };
}

export async function sendAgendaEmail(date: string, origin: string) {
  const to = agendaRecipients();
  if (!emailConfigured()) return { result: "skipped" as const, reason: "ORIGEN_SMTP2GO_API_KEY no está definida", guides: 0 };
  if (!to.length) return { result: "skipped" as const, reason: "ORIGEN_AGENDA_EMAILS no está definida", guides: 0 };
  const guides = await agendaGuides(date);
  const result = await sendEmailOnce(`agenda:${date}`, "agenda", { to, ...agendaEmail(date, guides, origin) });
  return { result, guides: guides.length };
}
