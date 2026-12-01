import { operationalStatuses } from "./delivery-statuses";
export function validGuideDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
}
export function nextGuideDate(value: string) {
  const d = new Date(`${value}T00:00:00Z`); d.setUTCDate(d.getUTCDate()+1); return d.toISOString().slice(0,10);
}
export function guideListQuery(params: URLSearchParams) {
  const page = params.get("page") ?? "1", search = (params.get("search") ?? "").trim(), company = (params.get("company") ?? "").trim();
  const status = params.get("status") ?? "Todos", desde = params.get("desde") ?? "", hasta = params.get("hasta") ?? "";
  if (!/^[1-9]\d{0,8}$/.test(page) || search.length>80 || company.length>120 || (status!=="Todos" && !(operationalStatuses as readonly string[]).includes(status)) || (desde && !validGuideDate(desde)) || (hasta && !validGuideDate(hasta)) || (desde && hasta && desde>hasta)) throw new Error("Revisa la página y los filtros de fechas.");
  return { page:Number(page), pageSize:50, search, company, status, desde, hasta };
}
export function agendaRange(params: URLSearchParams, now = Date.now()) {
  // Ecuador's calendar date, independent of the server timezone.
  const monday = new Date(now-5*60*60*1000); monday.setUTCHours(0,0,0,0); monday.setUTCDate(monday.getUTCDate()-((monday.getUTCDay()+6)%7));
  const sunday = new Date(monday); sunday.setUTCDate(sunday.getUTCDate()+6);
  const desde=params.get("desde") ?? monday.toISOString().slice(0,10), hasta=params.get("hasta") ?? sunday.toISOString().slice(0,10);
  if (!validGuideDate(desde) || !validGuideDate(hasta) || desde>hasta || Date.parse(hasta)-Date.parse(desde)>30*86400000) throw new Error("Selecciona un rango de agenda de hasta 31 días.");
  return { desde, hasta, end:nextGuideDate(hasta) };
}
