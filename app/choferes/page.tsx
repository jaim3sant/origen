"use client";
import { useRefreshOnReturn } from "../components/useRefreshOnReturn";
import { googleMapsUrl, hasCoordinates, wazeUrl } from "../../lib/delivery-location";
import DriverRoutes from "../components/DriverRoutes";
import GuideAlerts from "../components/GuideAlerts";
import LoadingScreen from "../components/LoadingScreen";
import DatePicker from "../components/DatePicker";
import DeliveryProof from "../components/DeliveryProof";
import { GuideTypeBadge, ReturnSummary } from "../components/GuideType";
import { guideTypeLabels, isDiscardReturn, isInboundGuide } from "../../lib/guide-types";
import { MAX_DELIVERY_PHOTOS, MAX_DELIVERY_UPLOAD_BYTES, prepareDeliveryPhoto } from "../../lib/prepare-delivery-photo";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
type Guia = {
  id: number;
  guideCode: string;
  company: string;
  deliveryPoint: string;
  guideType?: string;
  returnReason?: string | null;
  returnDestination?: string | null;
  returnAddress?: string | null;
  deliveryAddress: string;
  deliveryPlaceId?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  boxes: number;
  scheduledAt: string;
  notes: string;
  status: string;
};
function diasAtras(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function hoy() {
  const d = new Date(),
    y = d.getFullYear(),
    m = String(d.getMonth() + 1).padStart(2, "0"),
    day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function sumarDias(fecha: string, n: number) {
  const d = new Date(`${fecha}T12:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const Icono = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const ICONOS = {
  rutas: "M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm12-10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 17h6.5a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H16",
  agenda: "M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 8h2m4 0h2m-8 3h2",
  guias: "M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Zm0 0 9 4.5m0 0 9-4.5M12 12v9",
  historico: "M3 12a9 9 0 1 0 3-6.7M3 4v4h4m5-1v5l3 2",
};
export default function Choferes() {
  const [guias, setGuias] = useState<Guia[]>([]),
    [ok, setOk] = useState<boolean | null>(null),
    [pin, setPin] = useState(""),
    [error, setError] = useState(""),
    [fecha, setFecha] = useState(hoy()),
    [vista, setVista] = useState<"agenda" | "guias" | "historico">(
      "agenda",
    );
  const [desde, setDesde] = useState(() => diasAtras(30)),
    [hasta, setHasta] = useState(() => diasAtras(1)),
    [historico, setHistorico] = useState<Guia[]>([]),
    [cargandoHistorico, setCargandoHistorico] = useState(false),
    [errorHistorico, setErrorHistorico] = useState("");
  useEffect(() => {
    if (vista !== "historico") return;
    const controller = new AbortController();
    setHistorico([]);
    setErrorHistorico("");
    if (!desde || !hasta || desde > hasta) {
      setErrorHistorico("Selecciona un rango de fechas válido.");
      setCargandoHistorico(false);
      return;
    }
    setCargandoHistorico(true);
    (async () => {
      try {
        const r = await fetch(
          `/api/choferes/historico?desde=${desde}&hasta=${hasta}`,
          { signal: controller.signal },
        );
        const data = await r.json();
        if (!r.ok)
          throw new Error(data.error || "No se pudo cargar el histórico");
        setHistorico(data.guias ?? []);
      } catch (e) {
        if (!controller.signal.aborted)
          setErrorHistorico(
            e instanceof Error ? e.message : "No se pudo cargar el histórico",
          );
      } finally {
        if (!controller.signal.aborted) setCargandoHistorico(false);
      }
    })();
    return () => controller.abort();
  }, [vista, desde, hasta]);
  const agendaRequest = useRef(0);
  const [proofGuide, setProofGuide] = useState<Guia | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [proofError, setProofError] = useState("");
  const [savingProof, setSavingProof] = useState(false);
  useEffect(() => {
    const urls = photos.map(file => URL.createObjectURL(file)); setPreviews(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [photos]);
  function agregarFotos(files: FileList | null) {
    const nuevas = Array.from(files ?? []);
    if (!nuevas.length) return;
    const total = photos.length + nuevas.length;
    setPhotos(actuales => [...actuales, ...nuevas].slice(0, MAX_DELIVERY_PHOTOS));
    setProofError(total > MAX_DELIVERY_PHOTOS ? `Puedes subir hasta ${MAX_DELIVERY_PHOTOS} fotos por entrega.` : "");
  }
  const [errorAgenda, setErrorAgenda] = useState("");
  const [loginMode,setLoginMode] = useState<"account"|"legacy">("account");
  const [username,setUsername] = useState("");
  const [password,setPassword] = useState("");
  const [routeIds,setRouteIds] = useState<number[]|null>(null);
  const [myRoutes,setMyRoutes] = useState(false);
  useEffect(()=>setRouteIds(null),[fecha]);
  const [driverName,setDriverName] = useState("");
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [agendaCargada, setAgendaCargada] = useState("");
  const [proxima, setProxima] = useState<{ base: string; fecha: string | null; total: number } | null>(null);
  const [loggingIn,setLoggingIn] = useState(false);
  useEffect(()=>{if(ok===true)fetch('/api/choferes/session').then(r=>r.json()).then(d=>setDriverName(d.chofer?.name??"")).catch(()=>{})},[ok]);
  const cargar = async () => {
    const sequence = ++agendaRequest.current;
    setErrorAgenda("");
    try {
    const r = await fetch(`/api/agenda?desde=${fecha}&hasta=${fecha}`);
    if (sequence !== agendaRequest.current) return;
    if (r.status === 401) {
      setOk(false);
      return;
    }
    const data = await r.json();
    if (sequence !== agendaRequest.current) return;
    if (!r.ok) throw new Error(data.error || "No se pudo cargar la agenda.");
    setGuias(data.guias ?? []);
    setAgendaCargada(fecha);
    setOk(true);
    } catch (e) { if (sequence === agendaRequest.current) setErrorAgenda(e instanceof Error ? e.message : "No se pudo cargar la agenda."); }
  };
  useRefreshOnReturn(cargar, ok === true);
  useEffect(() => {
    setGuias([]);
    if (vista !== "historico") void cargar();
    return () => { agendaRequest.current++; };
  }, [fecha, vista]);
  const activas = useMemo(
    () =>
      guias
        .filter(
          (g) =>
            g.scheduledAt.startsWith(fecha),
        )
        .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
    [guias, fecha],
  );
  const agendaLista = agendaCargada === fecha;
  // Si el día está vacío, busca la próxima fecha con entregas (hasta 30 días) para sugerirla.
  useEffect(() => {
    if (ok !== true || !agendaLista || activas.length || vista === "historico") return;
    const controller = new AbortController();
    fetch(`/api/agenda?desde=${sumarDias(fecha, 1)}&hasta=${sumarDias(fecha, 30)}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { guias?: Guia[] } | null) => {
        if (!d) return;
        const futuras = (d.guias ?? []).filter((g) => !["Cancelada", "Sin disponibilidad"].includes(g.status)).map((g) => g.scheduledAt.slice(0, 10)).sort();
        const siguiente = futuras[0] ?? null;
        setProxima({ base: fecha, fecha: siguiente, total: futuras.filter((f) => f === siguiente).length });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [ok, agendaLista, activas.length, vista, fecha]);
  const items = useMemo(
    () => (vista === "historico" ? historico : routeIds ? activas.filter(g=>routeIds.includes(g.id)) : activas),
    [activas, historico, vista, routeIds],
  );
  async function entrar(e: FormEvent) {
    e.preventDefault();
    if(loggingIn)return;
    setLoggingIn(true);
    setError("");
    try {
    const r = await fetch("/api/choferes/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(loginMode==="account"?{username,password}:{pin}),
    });
    if (!r.ok) {
      setError((await r.json()).error || "No se pudo ingresar");
      return;
    }
    setPin(""); setPassword("");
    await cargar();
    } catch {setError("No se pudo ingresar. Reintenta.");} finally {setLoggingIn(false);}
  }
  async function salir(){await fetch('/api/choferes/session',{method:'DELETE'});agendaRequest.current++;setGuias([]);setHistorico([]);setProofGuide(null);setPhotos([]);setDriverName("");setOk(false);}
  async function avanzar(g: Guia) {
    if (vista === "historico" || (vista !== "guias" && g.status !== "Solicitada")) return;
    const siguiente: Record<string, string> = {
      Solicitada: "Confirmada",
      Confirmada: "Retirada",
      Retirada: "En ruta",
      "En ruta": "Entregada",
    };
    const nextStatus = siguiente[g.status];
    if (!nextStatus) return;
    if (nextStatus === "Entregada") {
      setPhotos([]); setProofError(""); setProofGuide(g); return;
    }
    const r = await fetch("/api/agenda", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: g.id, nextStatus }),
    });
    if (r.ok) {
      setGuias((gs) =>
        gs.map((x) => (x.id === g.id ? { ...x, status: nextStatus } : x)),
      );
      return;
    }
    alert((await r.json()).error || "No se pudo actualizar");
  }
  async function confirmarEntrega(e: FormEvent) {
    e.preventDefault();
    if (!proofGuide || savingProof) return;
    if (!photos.length) { setProofError("Sube al menos una foto del producto entregado para continuar."); return; }
    setSavingProof(true); setProofError("");
    try {
      const prepared: File[] = [];
      for (const photo of photos) prepared.push(await prepareDeliveryPhoto(photo));
      if (prepared.reduce((total, file) => total + file.size, 0) > MAX_DELIVERY_UPLOAD_BYTES)
        throw new Error("Las fotos pesan demasiado en conjunto. Quita alguna e inténtalo de nuevo.");
      const form = new FormData();
      form.set("id", String(proofGuide.id)); form.set("nextStatus", "Entregada");
      for (const file of prepared) form.append("photo", file);
      const r = await fetch("/api/agenda", { method: "PATCH", body: form });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || "No se pudo confirmar la entrega. Reintenta.");
      setGuias(gs => gs.map(g => g.id === proofGuide.id ? { ...g, status: "Entregada" } : g));
      setProofGuide(null); setPhotos([]);
      if (result.sheetSync === "pending") alert("La entrega y sus fotos quedaron guardadas. La actualización de Google Sheets está pendiente de sincronizar.");
    } catch (error) { setProofError(error instanceof Error ? error.message : "No se pudieron subir las fotos. Reintenta."); }
    finally { setSavingProof(false); }
  }
  async function reportar(
    g: Guia,
    nextStatus: "Entrega parcial" | "No entregada" | "No receptada",
  ) {
    if (
      vista !== "guias" ||
      !["Confirmada", "Retirada", "En ruta"].includes(g.status)
    )
      return;
    const reason = window.prompt(
      `Explica brevemente por qué la entrega queda como ${nextStatus.toLowerCase()}:`,
    );
    if (!reason?.trim()) return;
    const r = await fetch("/api/agenda", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: g.id, nextStatus, reason }),
    });
    if (r.ok) {
      setGuias((gs) =>
        gs.map((x) =>
          x.id === g.id
            ? {
                ...x,
                status: nextStatus,
                notes: `${x.notes}${x.notes ? "\n" : ""}Novedad del chofer: ${reason.trim()}`,
              }
            : x,
        ),
      );
      return;
    }
    alert((await r.json()).error || "No se pudo actualizar");
  }
  if (ok === null)
    return (
      <LoadingScreen message="Cargando agenda…" error={errorAgenda} onRetry={cargar} />
    );
  if (!ok)
    return (
      <main className="driver-shell">
        <form className="driver-login" onSubmit={entrar}>
          <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
          <span>ACCESO DE CHOFERES</span>
          <h1>Agenda de entregas</h1>
          {loginMode==="account"?<>
          <label>Usuario<input required autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} autoFocus disabled={loggingIn}/></label>
          <label>Contraseña<input required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} disabled={loggingIn}/></label>
          </>:<>
          <label>
            Clave
            <input
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              autoFocus
            />
          </label>
          </>}
          {error && <p className="error" role="alert">{error}</p>}
          <button disabled={loggingIn}>{loggingIn?'Ingresando…':'Ingresar'}</button>
          <button type="button" className="driver-login-mode" disabled={loggingIn} onClick={()=>{setLoginMode(loginMode==='account'?'legacy':'account');setError("");setPin("");setPassword("");}}>{loginMode==='account'?'Usar la clave compartida anterior':'Ingresar con usuario y contraseña'}</button>
        </form>
      </main>
    );
  return (
    <main className="driver-shell">
      {proofGuide && <div className="proof-overlay">
        <form className="proof-dialog" role="dialog" aria-modal="true" aria-labelledby="proof-title" onSubmit={confirmarEntrega}>
          <span className="eyebrow">{isDiscardReturn(proofGuide) ? "COMPROBANTE DE DESECHO" : "COMPROBANTE DE ENTREGA"}</span>
          <h2 id="proof-title">{isDiscardReturn(proofGuide) ? "Fotografías del desecho" : "Fotografías del producto entregado"}</h2>
          {isDiscardReturn(proofGuide) && <p>Toma fotos de la mercadería al momento de desecharla. Son la constancia del desecho.</p>}
          <p>{proofGuide.guideCode} · {proofGuide.deliveryPoint}</p>
          {photos.length < MAX_DELIVERY_PHOTOS && <>
            <label>{photos.length ? "Tomar otra foto" : "Tomar foto (obligatoria)"}
              <input autoFocus type="file" accept="image/*" capture="environment" disabled={savingProof} onChange={e => { agregarFotos(e.target.files); e.target.value = ""; }} />
            </label>
            <label className="proof-gallery">O elegir de la galería
              <input type="file" accept="image/*" multiple disabled={savingProof} onChange={e => { agregarFotos(e.target.files); e.target.value = ""; }} />
            </label>
          </>}
          {previews.length > 0 && <ul className="proof-previews" aria-label="Fotos seleccionadas">
            {previews.map((src, i) => <li key={src}>
              <img src={src} alt={`Vista previa de la foto ${i + 1}`} />
              <button type="button" disabled={savingProof} aria-label={`Quitar foto ${i + 1}`} onClick={() => { setPhotos(actuales => actuales.filter((_, j) => j !== i)); setProofError(""); }}>×</button>
            </li>)}
          </ul>}
          <p className="proof-count">{photos.length} de {MAX_DELIVERY_PHOTOS} fotos. El cliente podrá verlas como comprobante en su guía.</p>
          {proofError && <p className="error" role="alert">{proofError}</p>}
          <div className="proof-actions">
            <button type="button" disabled={savingProof} onClick={() => { setProofGuide(null); setPhotos([]); }}>Volver</button>
            <button className="driver-primary" disabled={savingProof || !photos.length}>{savingProof ? "Guardando fotos…" : `${photos.length > 1 ? `Subir ${photos.length} fotos` : "Subir foto"} y confirmar ${isDiscardReturn(proofGuide) ? "desecho" : "entrega"}`}</button>
          </div>
        </form>
      </div>}
      <header className="driver-header">
        <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
        <div className="driver-heading">
          <span>RUTA OPERATIVA</span>
          <h1>
            {myRoutes
              ? "Mis rutas"
              : vista === "agenda"
                ? "Entregas del día"
                : vista === "historico"
                  ? "Histórico de guías"
                  : "Guías del día"}
          </h1>
        </div>
        <div
          className="driver-menu"
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMenuAbierto(false); }}
          onKeyDown={(e) => { if (e.key === "Escape") setMenuAbierto(false); }}
        >
          <button
            type="button"
            className="driver-avatar"
            aria-haspopup="menu"
            aria-expanded={menuAbierto}
            aria-label={`Cuenta de ${driverName || "chofer"}`}
            onClick={() => setMenuAbierto((v) => !v)}
          >
            {(driverName.trim()[0] ?? "C").toUpperCase()}
          </button>
          {menuAbierto && (
            <div className="driver-menu-panel" role="menu">
              <p>
                <strong>{driverName || "Chofer"}</strong>
                <span>Sesión de chofer</span>
              </p>
              <button type="button" role="menuitem" onClick={() => { setMenuAbierto(false); void salir(); }}>
                Cerrar sesión
              </button>
            </div>
          )}
        </div>
      </header>
      <nav className="driver-nav" aria-label="Secciones">
        <button className={myRoutes ? "active" : ""} aria-current={myRoutes ? "page" : undefined} onClick={()=>setMyRoutes(true)}>
          <Icono d={ICONOS.rutas} /><span>Mis rutas</span>
        </button>
        <button
          className={!myRoutes && vista === "agenda" ? "active" : ""}
          aria-current={!myRoutes && vista === "agenda" ? "page" : undefined}
          onClick={() => {setMyRoutes(false);setRouteIds(null);setVista("agenda")}}
        >
          <Icono d={ICONOS.agenda} /><span>Agenda</span>
        </button>
        <button
          className={!myRoutes && vista === "guias" ? "active" : ""}
          aria-current={!myRoutes && vista === "guias" ? "page" : undefined}
          onClick={() => {setMyRoutes(false);setRouteIds(null);setVista("guias")}}
        >
          <Icono d={ICONOS.guias} /><span>Guías {activas.length > 0 && <b>{activas.length}</b>}</span>
        </button>
        <button
          className={!myRoutes && vista === "historico" ? "active" : ""}
          aria-current={!myRoutes && vista === "historico" ? "page" : undefined}
          onClick={() => {setMyRoutes(false);setRouteIds(null);setVista("historico")}}
        >
          <Icono d={ICONOS.historico} /><span>Histórico</span>
        </button>
      </nav>
      <GuideAlerts scope="driver" revision={guias.map(g => `${g.id}:${g.status}:${g.scheduledAt}`).join("|")} />
      {errorAgenda && <p role="alert">{errorAgenda} <button onClick={cargar}>Reintentar</button></p>}
      {myRoutes ? <><section className="driver-date driver-date-single"><label>Fecha de mis rutas<DatePicker aria-label="Fecha de mis rutas" value={fecha} onChange={setFecha}/></label></section><DriverRoutes date={fecha} onOpen={ids=>{setMyRoutes(false);setRouteIds(ids);setVista("guias")}}/></> : vista === "historico" ? (
        <section className="driver-history-filters">
          <label>
            Desde
            <DatePicker aria-label="Desde" value={desde} max={hasta} onChange={setDesde} />
          </label>
          <label>
            Hasta
            <DatePicker aria-label="Hasta" value={hasta} min={desde} max={diasAtras(1)} onChange={setHasta} />
          </label>
          <p>Por fecha programada · Solo consulta</p>
        </section>
      ) : (
        <section className="driver-date">
          <button
            aria-label="Día anterior"
            onClick={() => {
              const d = new Date(`${fecha}T12:00`);
              d.setDate(d.getDate() - 1);
              setFecha(d.toISOString().slice(0, 10));
            }}
          >
            ←
          </button>
          <DatePicker aria-label="Fecha de la ruta" value={fecha} onChange={setFecha} />
          <button
            aria-label="Día siguiente"
            onClick={() => {
              const d = new Date(`${fecha}T12:00`);
              d.setDate(d.getDate() + 1);
              setFecha(d.toISOString().slice(0, 10));
            }}
          >
            →
          </button>
        </section>
      )}
      {routeIds&&!myRoutes&&<p className="driver-route-filter">Mostrando mis entregas asignadas. <button onClick={()=>setRouteIds(null)}>Ver todas las guías</button></p>}
      <section className="driver-list" hidden={myRoutes}>
        {vista === "historico" && cargandoHistorico ? (
          <div className="driver-empty" role="status">
            Cargando histórico…
          </div>
        ) : vista === "historico" && errorHistorico ? (
          <div className="driver-empty" role="alert">
            {errorHistorico}
          </div>
        ) : items.length ? (
          !myRoutes && items.map((g, i) => {
            const accion: Record<string, string> = {
              Solicitada: "Confirmar guía",
              Confirmada: "Confirmar retiro",
              Retirada: "Iniciar ruta",
              "En ruta": isDiscardReturn(g) ? "Confirmar desecho" : "Confirmar entrega",
            };
            return (
              <article key={g.id}>
                <div className="driver-order">{i + 1}</div>
                <div className="driver-card-content">
                  <GuideTypeBadge type={g.guideType} />
                  <span className="driver-card-label">
                    {guideTypeLabels(g.guideType).company}
                  </span>
                  <h2 className="driver-company">{g.company}</h2>
                  <p
                    className={`driver-boxes ${g.boxes === 0 ? "pending-boxes" : ""}`}
                  >
                    {g.boxes > 0 ? (
                      <>
                        <b>{g.boxes}</b> {g.boxes === 1 ? "caja" : "cajas"}
                      </>
                    ) : (
                      <>⚠ Cajas por confirmar</>
                    )}
                  </p>
                  <span className="driver-card-label">{guideTypeLabels(g.guideType).point}</span>
                  <h3 className="driver-destination">{g.deliveryPoint}</h3>
                  {isInboundGuide(g.guideType) && !g.returnReason && <span className="guide-direction">{guideTypeLabels(g.guideType).direction}</span>}
                  <ReturnSummary guide={g} />
                  {g.deliveryAddress && <address>{g.deliveryAddress}</address>}
                  <time dateTime={g.scheduledAt}>
                    {g.scheduledAt.slice(0, 10).split("-").reverse().join("/")}{" "}
                    · {g.scheduledAt.slice(11, 16)}
                  </time>
                  {(g.deliveryAddress || hasCoordinates(g)) && (
                    <div className="map-links">
                      <a className="maps-link" href={googleMapsUrl(g)} target="_blank" rel="noopener noreferrer">
                        {hasCoordinates(g) ? "Ver en el mapa" : "Abrir en Maps"}
                      </a>
                      <a className="maps-link waze" href={wazeUrl(g)} target="_blank" rel="noopener noreferrer">
                        Waze
                      </a>
                    </div>
                  )}
                  <code>{g.guideCode}</code>
                  {g.notes && <small>{g.notes}</small>}
                  <strong>{g.status}</strong>
                  {g.status === "Entregada" && <DeliveryProof guideCode={g.guideCode} />}
                  {vista !== "historico" && (vista === "guias" || g.status === "Solicitada") && accion[g.status] && (
                    <button
                      className="driver-primary"
                      onClick={() => avanzar(g)}
                    >
                      {accion[g.status]}
                    </button>
                  )}
                  {vista === "guias" &&
                    ["Confirmada", "Retirada", "En ruta"].includes(
                      g.status,
                    ) && (
                      <details className="driver-problem">
                        <summary>Reportar problema</summary>
                        <button onClick={() => reportar(g, "Entrega parcial")}>
                          Entrega parcial
                        </button>
                        <button onClick={() => reportar(g, "No entregada")}>
                          No entregada
                        </button>
                        <button onClick={() => reportar(g, "No receptada")}>
                          No receptada
                        </button>
                      </details>
                    )}
                </div>
              </article>
            );
          })
        ) : (
          vista === "historico" ? (
            <div className="driver-empty">
              <Icono d={ICONOS.historico} />
              <strong>No hay guías en este rango de fechas.</strong>
              <p>Prueba con otras fechas de inicio y fin.</p>
            </div>
          ) : !agendaLista ? (
            <div className="driver-empty" role="status">Cargando guías…</div>
          ) : (
            <div className="driver-empty">
              <Icono d={ICONOS.agenda} />
              <strong>{routeIds ? "No tienes entregas asignadas para este día." : "No hay guías para este día."}</strong>
              {proxima?.base === fecha && (proxima.fecha ? (
                <>
                  <p>
                    La próxima entrega es el{" "}
                    {new Date(`${proxima.fecha}T12:00`).toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" })}
                    {" "}({proxima.total} {proxima.total === 1 ? "guía" : "guías"}).
                  </p>
                  <button type="button" onClick={() => setFecha(proxima.fecha!)}>Ir a ese día →</button>
                </>
              ) : (
                <p>No hay entregas programadas en los próximos 30 días.</p>
              ))}
            </div>
          )
        )}
      </section>
    </main>
  );
}
