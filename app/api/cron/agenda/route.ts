import { sendAgendaEmail, tomorrowInEcuador } from "../../../../lib/guide-emails";
import { validGuideDate } from "../../../../lib/guide-list-query";

// Vercel Cron (vercel.json) llama a esta ruta cada día a las 21:00 de Ecuador con
// "Authorization: Bearer <CRON_SECRET>" y envía a los socios la agenda de mañana.
// Para probar a mano: GET /api/cron/agenda?fecha=AAAA-MM-DD con el mismo encabezado.
// Cada fecha se envía una sola vez.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return Response.json({ error: "Acceso no autorizado" }, { status: 401 });
  const url = new URL(request.url);
  const date = url.searchParams.get("fecha") ?? tomorrowInEcuador();
  if (!validGuideDate(date)) return Response.json({ error: "Fecha inválida" }, { status: 400 });
  try {
    const origin = process.env.ORIGEN_PUBLIC_URL?.replace(/\/+$/, "") || url.origin;
    const outcome = await sendAgendaEmail(date, origin);
    return Response.json({ fecha: date, ...outcome }, { status: outcome.result === "failed" ? 502 : 200 });
  } catch (error) {
    console.error(`Agenda ${date}: ${error instanceof Error ? error.message : "error"}`);
    return Response.json({ error: "No se pudo enviar la agenda" }, { status: 500 });
  }
}
