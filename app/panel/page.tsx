"use client";
import { resolveCompanyColor } from "../../lib/company-colors";
import { useRefreshOnReturn } from "../components/useRefreshOnReturn";
import { operationalStatuses, unavailableFromStatuses } from "../../lib/delivery-statuses";
import { deliveryHours } from "../../lib/delivery-hours";
import AdminRegistrations from "../components/AdminRegistrations";
import AdminClients from "../components/AdminClients";
import AdminRoutes from "../components/AdminRoutes";
import AdminDrivers from "../components/AdminDrivers";
import AdminAccounts, { type AdminSession } from "../components/AdminAccounts";
import GuideAlerts from "../components/GuideAlerts";
import LoadingScreen from "../components/LoadingScreen";
import DatePicker from "../components/DatePicker";
import DeliveryProof from "../components/DeliveryProof";
import AddressField from "../components/AddressField";
import { GuideTypeBadge, GuideTypePicker, ReturnDetailsFields, ReturnSummary } from "../components/GuideType";
import { DEFAULT_GUIDE_TYPE, DEFAULT_RETURN_DESTINATION, GUIDE_TYPES, guideTypeLabel, guideTypeLabels } from "../../lib/guide-types";
import { googleMapsUrl, type DeliveryLocation } from "../../lib/delivery-location";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  buildGuideEditPatch,
  guideToEditForm,
  type GuideEditForm,
} from "../../lib/admin-guide-edit";

type Guia = {
  id: number;
  guideCode: string;
  trackingToken: string | null;
  company: string;
  deliveryPoint: string;
  deliveryAddress: string;
  deliveryPlaceId?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  boxes: number;
  boxesDelivered: number | null;
  scheduledAt: string;
  deliveredAt: string | null;
  notes: string;
  serviceType: string | null;
  guideType: string;
  returnReason: string | null;
  returnDestination: string | null;
  returnAddress: string;
  status: string;
};
type NuevaGuia = {
  tipoGuia: string;
  devolucion: { reason: string; destination: string; address: string };
  empresa: string;
  clientePuntual: string;
  punto: string;
  direccion: string;
  ubicacion: DeliveryLocation | null;
  cajas: string;
  fecha: string;
  bloque: string;
  tipoServicio: string;
  notas: string;
};
type EdicionGuia = GuideEditForm;
type SyncHealth = {
  state: "ok" | "warning" | "offline";
  pendingCount: number;
  pendingGuides: string[];
  lastAttemptAt: string | null;
};
const estados: readonly string[] = operationalStatuses;
const nuevaVacia = (): NuevaGuia => ({
  tipoGuia: DEFAULT_GUIDE_TYPE,
  devolucion: { reason: "", destination: DEFAULT_RETURN_DESTINATION, address: "" },
  empresa: "",
  clientePuntual: "",
  punto: "",
  direccion: "",
  ubicacion: null,
  cajas: "",
  fecha: "",
  bloque: "",
  tipoServicio: "Entrega especial",
  notas: "",
});
const dias = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
];
function inicioSemana(base = new Date()) {
  const d = new Date(base);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
function isoDia(d: Date) {
  const y = d.getFullYear(),
    m = String(d.getMonth() + 1).padStart(2, "0"),
    day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Vistas de gestión: no cargan guías ni muestran alertas o sincronización.
const GESTION = ["clientes", "choferes", "rutas", "administradores"];

export default function Panel() {
  const [clientSection,setClientSection] = useState<"accounts"|"registrations">("accounts");
  const refreshCompanyMetadata = () => { fetch("/api/empresas").then(r=>r.json()).then(data=>{setEmpresas(data.empresas??[]);setCompanyColors(data.colores??{});}).catch(()=>{}); };
  const [companyColors, setCompanyColors] = useState<Record<string, string>>({});
  const companyStyle = (company: string) => ({ borderLeftColor: resolveCompanyColor(company, companyColors) });
  const [guias, setGuias] = useState<Guia[]>([]),
    [empresas, setEmpresas] = useState<string[]>([]),
    [cargando, setCargando] = useState(true),
    [autorizado, setAutorizado] = useState<boolean | null>(null),
    [pin, setPin] = useState(""),
    [usuario, setUsuario] = useState(""),
    [clave, setClave] = useState(""),
    [modoPin, setModoPin] = useState(false),
    [ingresando, setIngresando] = useState(false),
    [sesion, setSesion] = useState<AdminSession | null>(null),
    [setupDisponible, setSetupDisponible] = useState(false),
    [aviso, setAviso] = useState(""),
    [error, setError] = useState(""),
    [filtro, setFiltro] = useState("Todos"),
    [vista, setVista] = useState<"agenda" | "guias" | "clientes" | "choferes" | "rutas" | "administradores">("guias"),
    [semana, setSemana] = useState(() => inicioSemana()),
    [compartir, setCompartir] = useState<{
      items: Guia[];
      titulo: string;
    } | null>(null),
    [creando, setCreando] = useState(false),
    [nueva, setNueva] = useState<NuevaGuia>(() => nuevaVacia()),
    [guardando, setGuardando] = useState(false),
    [errorCrear, setErrorCrear] = useState(""),
    [editando, setEditando] = useState<Guia | null>(null),
    [edicion, setEdicion] = useState<EdicionGuia | null>(null),
    [errorEditar, setErrorEditar] = useState(""),
    [syncHealth, setSyncHealth] = useState<SyncHealth | null>(null),
    [reintentandoSync, setReintentandoSync] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [busqueda, setBusqueda] = useState("");
  const [empresaFiltro, setEmpresaFiltro] = useState("");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");
  const [pagination, setPagination] = useState({ page:1, pageSize:50, total:0, totalPages:1 });
  const [summary, setSummary] = useState<{ total:number; activeBoxes:number; counts:Record<string,number> }>({ total:0, activeBoxes:0, counts:{} });
  const [listError, setListError] = useState("");
  const requestSequence = useRef(0);
  const cargarSync = async () => {
    try {
      const response = await fetch("/api/guias/sync-status");
      if (response.ok) setSyncHealth(await response.json());
    } catch { setSyncHealth({ state: "offline", pendingCount: 0, pendingGuides: [], lastAttemptAt: null }); }
  };
  const cargar = async () => {
    if (GESTION.includes(vista)) return;
    const sequence = ++requestSequence.current;
    setListError("");
    const end = new Date(semana); end.setDate(end.getDate()+6);
    const params = new URLSearchParams(vista === "agenda"
      ? { desde:isoDia(semana), hasta:isoDia(end) }
      : { page:String(pagina), status:filtro, search:busqueda, company:empresaFiltro, desde:fechaDesde, hasta:fechaHasta });
    try {
      const r = await fetch(`${vista === "agenda" ? "/api/agenda" : "/api/guias"}?${params}`);
      if (sequence !== requestSequence.current) return;
      if (r.status === 401) { setAutorizado(false); return; }
      const d = await r.json();
      if (sequence !== requestSequence.current) return;
      if (!r.ok) throw new Error(d.error || "No se pudieron cargar las guías.");
      setGuias(d.guias ?? []);
      if (d.pagination) { setPagination(d.pagination); if (d.pagination.page !== pagina) setPagina(d.pagination.page); }
      if (d.summary) setSummary(d.summary);
      setAutorizado(true);
      refreshCompanyMetadata();
      void cargarSync();
    } catch (e) { if (sequence === requestSequence.current) setListError(e instanceof Error ? e.message : "No se pudieron cargar las guías."); }
    finally { if (sequence === requestSequence.current) setCargando(false); }
  };
  useRefreshOnReturn(cargar, autorizado === true && !GESTION.includes(vista));
  const [guiasAbiertas, setGuiasAbiertas] = useState<Set<number>>(() => new Set());
  const alternarGuia = (id: number) => setGuiasAbiertas((actual) => {
    const siguiente = new Set(actual);
    if (siguiente.has(id)) siguiente.delete(id); else siguiente.add(id);
    return siguiente;
  });
  const [refresco, setRefresco] = useState<"" | "cargando" | "listo">("");
  const refrescoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  async function actualizarLista() {
    clearTimeout(refrescoTimer.current);
    setRefresco("cargando");
    await cargar();
    setRefresco("listo");
    refrescoTimer.current = setTimeout(() => setRefresco(""), 2000);
  }
  // creado: usuario recién creado desde la configuración inicial; la sesión de
  // instalación deja de valer y se vuelve al ingreso con usuario y contraseña.
  const cargarSesion = async (creado?: string) => {
    if (creado && sesion?.setup) {
      setUsuario(creado);
      setAviso(`Listo: el administrador ${creado} fue creado. Ingresa con su contraseña.`);
    }
    try {
      const r = await fetch("/api/admin/session");
      const d = await r.json();
      setSesion(d.authenticated ? d.admin : null);
      setSetupDisponible(Boolean(d.setupAvailable));
      if (r.status === 401) {
        setAutorizado(false);
        setCargando(false);
        if (!d.setupAvailable) setModoPin(false);
      }
      else if (r.ok) setAutorizado(true);
      if (d.admin?.setup) setVista("administradores");
    } catch { /* El listado de guías informa los errores de conexión. */ }
  };
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("vista") === "agenda") setVista("agenda");
    void cargarSesion();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (GESTION.includes(vista)) return;
    setGuias([]); setCargando(true);
    const timer = window.setTimeout(() => { void cargar(); }, 200);
    return () => { window.clearTimeout(timer); requestSequence.current++; };
  }, [vista, semana, pagina, filtro, busqueda, empresaFiltro, fechaDesde, fechaHasta]);

  useEffect(() => {
    if (GESTION.includes(vista) || syncHealth?.state !== "warning" || reintentandoSync || autorizado !== true) return;
    const timer = window.setTimeout(() => { void reintentarSincronizacion(); }, 5000);
    return () => window.clearTimeout(timer);
  }, [syncHealth?.state, syncHealth?.pendingCount, reintentandoSync, autorizado, vista]);
  const visibles = guias;
  const semanaDias = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const d = new Date(semana);
        d.setDate(d.getDate() + i);
        return d;
      }),
    [semana],
  );
  const activas = guias.filter(
    (g) => !["Cancelada", "Cancelación solicitada", "Sin disponibilidad"].includes(g.status),
  );

  async function ingresar(e: FormEvent) {
    e.preventDefault();
    if (ingresando) return;
    setError("");
    setIngresando(true);
    try {
      const r = await fetch("/api/admin/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(modoPin ? { pin } : { username: usuario, password: clave }),
      });
      if (!r.ok) {
        setError((await r.json()).error || "No se pudo ingresar");
        return;
      }
      setPin("");
      setClave("");
      setAviso("");
      setCargando(true);
      await cargarSesion();
      await cargar();
    } catch {
      setError("No se pudo conectar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setIngresando(false);
    }
  }
  async function salir() {
    await fetch("/api/admin/session", { method: "DELETE" });
    setGuias([]);
    setSesion(null);
    setAutorizado(false);
    await cargarSesion();
  }
  async function reintentarSincronizacion() {
    setReintentandoSync(true);
    try {
      await fetch("/api/guias/reconcile-pending", { method: "POST" });
      await cargarSync();
    } finally { setReintentandoSync(false); }
  }
  // "Sin disponibilidad" avisa al cliente por correo: se confirma antes para evitar un clic por error.
  function confirmarSinDisponibilidad(codigo: string) {
    return window.confirm(
      `¿Marcar la guía ${codigo} sin disponibilidad?\n\nSe enviará un correo al cliente avisando que no podemos atenderla.`,
    );
  }
  async function actualizar(
    id: number,
    change: { status?: string; scheduledAt?: string },
  ) {
    if (change.status === "Sin disponibilidad") {
      const guia = guias.find((g) => g.id === id);
      if (!confirmarSinDisponibilidad(guia?.guideCode ?? `#${id}`)) { await cargar(); return; }
    }
    const r = await fetch("/api/guias", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, ...change }),
    });
    if (r.status === 401) {
      setAutorizado(false);
      return;
    }
    const d = await r.json();
    if (r.ok) {
      await cargar();
      return;
    }
    alert(d.error || "No se pudo actualizar la guía");
    await cargar();
  }
  function abrirEdicion(g: Guia) {
    setEditando(g);
    setErrorEditar("");
    setEdicion(guideToEditForm(g));
  }
  async function guardarEdicion(e: FormEvent) {
    e.preventDefault();
    if (!editando || !edicion) return;
    setErrorEditar("");
    const boxes = Number(edicion.boxes);
    if (!Number.isInteger(boxes) || boxes < 1) {
      setErrorEditar("Ingresa la cantidad definitiva de cajas.");
      return;
    }
    const change = buildGuideEditPatch(editando,edicion);
    if (Object.keys(change).length === 1) {
      setEditando(null);
      setEdicion(null);
      return;
    }
    if (change.status === "Sin disponibilidad" && !confirmarSinDisponibilidad(editando.guideCode)) return;
    setGuardando(true);
    try {
      const r = await fetch("/api/guias", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo guardar la corrección");
      await cargar();
      setEditando(null);
      setEdicion(null);
      if (d.sheetSync === "pending")
        alert(
          "La corrección quedó guardada en Origen y pendiente de sincronizar con Google Sheets.",
        );
    } catch (err) {
      setErrorEditar(
        err instanceof Error ? err.message : "No se pudo guardar la corrección",
      );
    } finally {
      setGuardando(false);
    }
  }
  async function copiar(g: Guia) {
    if (!g.trackingToken) return;
    await navigator.clipboard.writeText(
      `${window.location.origin}/seguimiento?token=${g.trackingToken}`,
    );
    alert("Enlace de seguimiento copiado");
  }
  const creationInFlight = useRef(false);
  const creationAttempt = useRef<{ payload: string; requestId: string } | null>(null);
  async function crearGuia(e: FormEvent) {
    e.preventDefault();
    if (creationInFlight.current) return;
    setErrorCrear("");
    const company =
      nueva.empresa === "__puntual__"
        ? nueva.clientePuntual.trim()
        : nueva.empresa;
    if (!company) {
      setErrorCrear("Selecciona una empresa o escribe el cliente puntual.");
      return;
    }
    creationInFlight.current = true;
    setGuardando(true);
    try {
      const body = { company, pedidos: [{ punto: nueva.punto, direccion: nueva.direccion, ubicacion: nueva.ubicacion, cajas: nueva.cajas, fechaHora: `${nueva.fecha}T${nueva.bloque}`, tipoServicio: nueva.tipoServicio, tipoGuia: nueva.tipoGuia, motivoDevolucion: nueva.devolucion.reason, destinoDevolucion: nueva.devolucion.destination, direccionDestino: nueva.devolucion.address, notas: nueva.notas }] };
      const payload = JSON.stringify(body);
      if (creationAttempt.current?.payload !== payload) creationAttempt.current = { payload, requestId: crypto.randomUUID() };
      const r = await fetch("/api/guias", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, requestId: creationAttempt.current.requestId }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo crear la guía");
      creationAttempt.current = null;
      setCreando(false);
      setNueva(nuevaVacia());
      await cargar();
      alert(d.guias[0].reused ? `Esta solicitud ya estaba registrada como ${d.guias[0].codigo}. Evitamos crear un duplicado.` : `Guía ${d.guias[0].codigo} creada correctamente.`);
    } catch (err) {
      setErrorCrear(
        err instanceof Error ? err.message : "No se pudo crear la guía",
      );
    } finally {
      creationInFlight.current = false;
      setGuardando(false);
    }
  }
  function textoAgenda(items: Guia[], titulo: string) {
    const ordenadas = [...items].sort((a, b) =>
      a.scheduledAt.localeCompare(b.scheduledAt),
    );
    return [
      `ORIGEN LOGISTICS — ${titulo}`,
      "",
      ...ordenadas.flatMap((g) => [
        `${g.scheduledAt.slice(11, 16)} · ${g.deliveryPoint}`,
        `${g.company} · ${g.boxes > 0 ? `${g.boxes} ${g.boxes === 1 ? "caja" : "cajas"}` : "Cantidad por confirmar"}${g.deliveryAddress ? ` · ${g.deliveryAddress}` : ""}`,
        `${g.guideCode} · ${g.status}`,
        "",
      ]),
    ]
      .join("\n")
      .trim();
  }
  function compartirAgenda(items: Guia[], titulo: string) {
    if (items.length) setCompartir({ items, titulo });
  }
  function abrirGmail() {
    if (!compartir) return;
    const body = `${textoAgenda(compartir.items, compartir.titulo)}\n\nAgenda actualizada: ${window.location.origin}/choferes`;
    window.open(
      `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(`Origen Logistics — ${compartir.titulo}`)}&body=${encodeURIComponent(body)}`,
      "_blank",
    );
    setCompartir(null);
  }
  async function copiarAgendaLink() {
    await navigator.clipboard.writeText(`${window.location.origin}/choferes`);
    alert("Link de la agenda copiado.");
    setCompartir(null);
  }
  function compartirPDF() {
    if (!compartir) return;
    const safe = (v: string) =>
      v.replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c]!,
      );
    const rows = [...compartir.items]
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .map(
        (g) =>
          `<tr><td>${safe(g.scheduledAt.slice(11, 16))}</td><td><b>${safe(g.deliveryPoint)}</b><br><small>${safe(g.deliveryAddress || "")}</small></td><td>${safe(g.company)}</td><td>${g.boxes}</td><td>${safe(g.status)}</td></tr>`,
      )
      .join("");
    const w = window.open("", "_blank");
    if (!w) {
      alert("Permite las ventanas emergentes para generar el PDF.");
      return;
    }
    w.document.write(
      `<!doctype html><html><head><title>${safe(compartir.titulo)}</title><style>body{font-family:Arial;color:#10213d;padding:32px}header{border-bottom:3px solid #10213d;margin-bottom:22px}h1{margin:0 0 6px}p{color:#647188}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px;border-bottom:1px solid #ddd;font-size:12px}th{background:#10213d;color:white}small{color:#666}@media print{body{padding:0}}</style></head><body><header><h1>Origen Logistics</h1><p>${safe(compartir.titulo)}</p></header><table><thead><tr><th>Hora</th><th>Entrega</th><th>Empresa</th><th>Cajas</th><th>Estado</th></tr></thead><tbody>${rows}</tbody></table><script>window.onload=()=>window.print()<\/script></body></html>`,
    );
    w.document.close();
    setCompartir(null);
  }
  function cambiarPagina(page: number) {
    setPagina(page);
    document.querySelector(".guide-search")?.scrollIntoView({ behavior:"smooth", block:"start" });
  }
  function moverSemana(n: number) {
    setSemana((s) => {
      const d = new Date(s);
      d.setDate(d.getDate() + n * 7);
      return d;
    });
  }
  if (autorizado === null)
    return (
      <LoadingScreen message="Verificando acceso…" error={listError} onRetry={cargar} />
    );
  if (!autorizado)
    return (
      <main className="login-shell">
        <form className="login-card" onSubmit={ingresar}>
          <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
          <span className="eyebrow">ACCESO INTERNO</span>
          <h1>Panel Origen</h1>
          {modoPin ? (
            <>
              <p>Configuración inicial: ingresa la clave de instalación para crear el primer administrador.</p>
              <label>
                Clave de instalación
                <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="off" autoFocus disabled={ingresando} />
              </label>
            </>
          ) : (
            <>
              <p>Ingresa con tu usuario y contraseña de administrador.</p>
              <label>
                Usuario
                <input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required disabled={ingresando} />
              </label>
              <label>
                Contraseña
                <input type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="current-password" required disabled={ingresando} />
              </label>
            </>
          )}
          {aviso && !error && <p className="client-created" role="status">{aviso}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="submit" disabled={ingresando}>{ingresando ? "Ingresando…" : "Ingresar"}</button>
          {(setupDisponible || modoPin) && (
            <button type="button" className="driver-login-mode" disabled={ingresando} onClick={() => { setModoPin(!modoPin); setError(""); setPin(""); }}>
              {modoPin ? "Ingresar con usuario y contraseña" : "Primera vez: usar clave de instalación"}
            </button>
          )}
          <a href="/">Volver al formulario</a>
        </form>
      </main>
    );
  return (
    <main className="panel-shell">
      <header className="topbar">
        <a className="brand" href="/">
          <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
        </a>
        <div className="admin-actions">
          <button
            className="panel-link create-guide-button"
            onClick={() => setCreando(true)}
          >
            + Crear guía
          </button>
          <a className="panel-link" href="/choferes">
            Vista choferes
          </a>
          {sesion && <span className="admin-identity" title={sesion.username ?? undefined}>{sesion.name}</span>}
          <button className="panel-link" onClick={salir}>
            Cerrar sesión
          </button>
        </div>
      </header>
      {!GESTION.includes(vista) && <GuideAlerts scope="admin" revision={guias.map(g => `${g.id}:${g.status}:${g.scheduledAt}`).join("|")} />}
      <section className="panel-title">
        <div>
          <span className="eyebrow">CONTROL OPERATIVO</span>
          <h1>{vista === "administradores" ? "Administradores" : vista === "rutas" ? "Asignación de rutas" : vista === "choferes" ? "Choferes" : vista === "clientes" ? "Clientes" : vista === "guias" ? "Guías de clientes" : "Agenda semanal"}</h1>
          <p>
            {vista === "administradores" ? "Personas con acceso completo a este panel." : vista === "rutas" ? "Distribuye entregas entre tus choferes disponibles y revisa el avance." : vista === "choferes" ? "Crea usuarios y administra el acceso de tus choferes." : vista === "clientes" ? "Crea clientes y habilita su acceso al portal." : vista === "guias"
              ? "Solicitudes recibidas y estado actual de cada entrega."
              : "Planificación directa desde las solicitudes de Origen."}
          </p>
        </div>
        {!GESTION.includes(vista) && (
          <button
            type="button"
            className={`refresh-button ${refresco === "cargando" ? "loading" : ""}`}
            onClick={actualizarLista}
            disabled={refresco === "cargando"}
            aria-live="polite"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
            {refresco === "cargando" ? "Actualizando…" : refresco === "listo" ? "Actualizado ✓" : "Actualizar"}
          </button>
        )}
        <nav className="view-switch" aria-label="Secciones del panel">
          <button
            className={vista === "guias" ? "selected" : ""}
            onClick={() => setVista("guias")}
          >
            Guías
          </button>
          <button
            className={vista === "agenda" ? "selected" : ""}
            onClick={() => setVista("agenda")}
          >
            Agenda
          </button>
          <button className={vista === "rutas" ? "selected" : ""} onClick={() => setVista("rutas")}>Rutas</button>
          <button className={vista === "clientes" ? "selected" : ""} onClick={() => setVista("clientes")}>Clientes</button>
          <button className={vista === "choferes" ? "selected" : ""} onClick={() => setVista("choferes")}>Choferes</button>
          <button className={vista === "administradores" ? "selected" : ""} onClick={() => setVista("administradores")}>Administradores</button>
        </nav>
      </section>
      {!GESTION.includes(vista) && listError && <div className="guide-load-error" role="alert">{listError} <button onClick={cargar}>Reintentar</button></div>}
      {!GESTION.includes(vista) && syncHealth && (
        <section className={`sync-health sync-compact ${syncHealth.state}`} aria-live="polite">
          <span className="sync-dot" />
          <p>
            <strong>Google Sheets</strong>
            <span>{syncHealth.state === "ok" ? "Todo sincronizado" : syncHealth.state === "offline" ? "Conexión no disponible" : `${syncHealth.pendingCount} guía${syncHealth.pendingCount === 1 ? "" : "s"} pendiente${syncHealth.pendingCount === 1 ? "" : "s"} de sincronizar`}</span>
            {syncHealth.state === "warning" && syncHealth.pendingGuides.length > 0 && <small>{syncHealth.pendingGuides.join(", ")}</small>}
          </p>
          {syncHealth.state === "warning" && (
            <button className="panel-link" disabled={reintentandoSync} onClick={reintentarSincronizacion}>
              {reintentandoSync ? "Reintentando…" : "Reintentar ahora"}
            </button>
          )}
        </section>
      )}
      {sesion?.setup && (
        <div className="admin-setup-banner" role="status">
          <strong>Configuración inicial.</strong> Entraste con la clave de instalación. Crea tu usuario de administrador: en cuanto exista, esta clave dejará de abrir el panel.
        </div>
      )}
      {vista === "administradores" ? <AdminAccounts session={sesion} onChanged={cargarSesion} /> : vista === "rutas" ? <AdminRoutes/> : vista === "choferes" ? <AdminDrivers/> : vista === "clientes" ? <><nav className="client-subnav" aria-label="Gestión de clientes"><button className={clientSection==="accounts"?"selected":""} onClick={()=>setClientSection("accounts")}>Usuarios y accesos</button><button className={clientSection==="registrations"?"selected":""} onClick={()=>setClientSection("registrations")}>Registros nuevos</button></nav>{clientSection==="accounts"?<AdminClients onCreated={refreshCompanyMetadata}/>:<AdminRegistrations onApproved={refreshCompanyMetadata} colors={companyColors}/>}</> : vista === "guias" ? (
        <>
          <section className="stats">
            <div>
              <span>{summary.total}</span> guías · filtros actuales
            </div>
            <div>
              <span>{summary.activeBoxes}</span> cajas activas
            </div>
            <div>
              <span>
                {summary.counts.Solicitada ?? 0}
              </span>{" "}
              por confirmar
            </div>
            <div>
              <span>
                {
                  summary.counts["Cancelación solicitada"] ?? 0
                }
              </span>{" "}
              cancelaciones pendientes
            </div>
          </section>
          <div className="guide-search" role="search" aria-label="Buscar guías">
            <label>Número de guía<input type="search" value={busqueda} placeholder="Ej. 000135" maxLength={80} onChange={e=>{setBusqueda(e.target.value);setPagina(1);}} /></label>
            <label>Cliente<select value={empresaFiltro} onChange={e=>{setEmpresaFiltro(e.target.value);setPagina(1);}}><option value="">Todos los clientes</option>{empresas.map(e=><option key={e}>{e}</option>)}</select></label>
            <label>Entrega desde<DatePicker aria-label="Entrega desde" clearable placeholder="Cualquier fecha" value={fechaDesde} max={fechaHasta || undefined} onChange={v=>{setFechaDesde(v);setPagina(1);}} /></label>
            <label>Entrega hasta<DatePicker aria-label="Entrega hasta" clearable placeholder="Cualquier fecha" value={fechaHasta} min={fechaDesde || undefined} onChange={v=>{setFechaHasta(v);setPagina(1);}} /></label>
            <button onClick={()=>{setBusqueda("");setEmpresaFiltro("");setFechaDesde("");setFechaHasta("");setFiltro("Todos");setPagina(1);}}>Limpiar filtros</button>
          </div>
          <div className="filters">
            {["Todos", ...estados].map((e) => {
              const cantidad =
                e === "Todos"
                  ? summary.total
                  : summary.counts[e] ?? 0;
              return (
                <button
                  key={e}
                  className={filtro === e ? "active" : ""}
                  onClick={() => { setFiltro(e); setPagina(1); }}
                >
                  <span>{e}</span>
                  <b>{cantidad}</b>
                </button>
              );
            })}
          </div>
          <section className="guide-list">
            {cargando ? <div className="empty" role="status">Cargando guías…</div> : listError ? <div className="empty">No se pudo cargar este resultado.</div> : visibles.length === 0 ? (
              <div className="empty">No hay guías que coincidan con estos filtros.</div>
            ) : (
              visibles.map((g) => {
                const abierta = guiasAbiertas.has(g.id);
                const incidencia = !estados.includes(g.status);
                const fecha = new Date(g.scheduledAt);
                return (
                <article
                  className={`guide-row company-colored ${abierta ? "open" : ""} ${incidencia ? "cancellation-requested" : ""}`}
                  style={companyStyle(g.company)}
                  key={g.id}
                >
                  <div className="guide-row-main" onClick={() => alternarGuia(g.id)}>
                    <div className="guide-row-when">
                      <strong>{fecha.toLocaleDateString("es-EC", { day: "numeric", month: "short" })}</strong>
                      <span>{fecha.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</span>
                    </div>
                    <div className="guide-row-client">
                      <code>{g.guideCode}</code> <GuideTypeBadge type={g.guideType} />
                      <h2 className="guide-company">{g.company}</h2>
                      <p className={`guide-boxes ${g.boxes === 0 ? "pending-boxes" : ""}`}>
                        {g.boxes > 0 ? (
                          <>
                            <b>{g.boxes}</b> {g.boxes === 1 ? "caja" : "cajas"}
                          </>
                        ) : (
                          <>⚠ Cajas por confirmar</>
                        )}
                      </p>
                    </div>
                    <div className="guide-row-destination">
                      <h3 className="guide-destination">{g.deliveryPoint}</h3>
                      {g.deliveryAddress && <small>{g.deliveryAddress}</small>}
                      <ReturnSummary guide={g} />
                    </div>
                    <div className="guide-row-status" onClick={(e) => e.stopPropagation()}>
                      <select
                        className="status-chip"
                        data-status={g.status}
                        aria-label={`Estado de ${g.guideCode}`}
                        value={g.status}
                        onChange={(e) => actualizar(g.id, { status: e.target.value })}
                      >
                        {incidencia && <option value={g.status} disabled>{g.status}</option>}
                        {estados.map((st) => (
                          <option key={st}>{st}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="guide-row-toggle"
                      aria-expanded={abierta}
                      aria-controls={`guia-${g.id}`}
                      aria-label={`${abierta ? "Ocultar" : "Ver"} detalle de ${g.guideCode}`}
                      onClick={(e) => { e.stopPropagation(); alternarGuia(g.id); }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                    </button>
                  </div>
                  {abierta && (
                    <div className="guide-row-detail" id={`guia-${g.id}`}>
                      <dl>
                        <div>
                          <dt>Programada</dt>
                          <dd>{fecha.toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" })}</dd>
                        </div>
                        {g.deliveredAt && (
                          <div>
                            <dt>Entregada</dt>
                            <dd>{new Date(g.deliveredAt).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" })}</dd>
                          </div>
                        )}
                        {g.deliveryAddress && (
                          <div className="wide">
                            <dt>{guideTypeLabels(g.guideType).address}</dt>
                            <dd>
                              {g.deliveryAddress}{" "}
                              <a className="guide-map-link" href={googleMapsUrl(g)} target="_blank" rel="noopener noreferrer">Ver en el mapa ↗</a>
                            </dd>
                          </div>
                        )}
                        {g.notes && (
                          <div className="wide">
                            <dt>Notas</dt>
                            <dd>{g.notes}</dd>
                          </div>
                        )}
                      </dl>
                      {incidencia && (
                        <strong className="cancellation-alert">
                          Incidencia: {g.status}
                        </strong>
                      )}
                      {g.status === "Entregada" && <DeliveryProof guideCode={g.guideCode} />}
                      <div className="guide-actions">
                        <button
                          className="edit-guide"
                          onClick={() => abrirEdicion(g)}
                        >
                          Editar guía
                        </button>
                        {(unavailableFromStatuses as readonly string[]).includes(g.status) && (
                          <button
                            className="unavailable-guide"
                            onClick={() => actualizar(g.id, { status: "Sin disponibilidad" })}
                          >
                            Sin disponibilidad
                          </button>
                        )}
                        {g.trackingToken && (
                          <>
                            <a
                              href={`/seguimiento?token=${g.trackingToken}`}
                              target="_blank"
                            >
                              Ver ficha
                            </a>
                            <button onClick={() => copiar(g)}>
                              Copiar enlace
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </article>
                );
              })
            )}
          </section>
          <nav className="guide-pagination" aria-label="Páginas de guías">
            <span aria-live="polite">{cargando ? "Cargando…" : pagination.total ? `${(pagination.page-1)*pagination.pageSize+1}–${Math.min(pagination.page*pagination.pageSize,pagination.total)} de ${pagination.total} guías` : "0 guías"}</span>
            <div><button disabled={cargando || pagination.page<=1} onClick={()=>cambiarPagina(1)}>Primera</button><button disabled={cargando || pagination.page<=1} onClick={()=>cambiarPagina(pagination.page-1)}>← Anterior</button><span>Página {pagination.page} de {pagination.totalPages}</span><button disabled={cargando || pagination.page>=pagination.totalPages} onClick={()=>cambiarPagina(pagination.page+1)}>Siguiente →</button><button disabled={cargando || pagination.page>=pagination.totalPages} onClick={()=>cambiarPagina(pagination.totalPages)}>Última</button></div>
          </nav>
        </>
      ) : (
        <>
          <section className="week-nav">
            <button onClick={() => moverSemana(-1)}>← Anterior</button>
            <strong>
              {semana.toLocaleDateString("es-EC", {
                day: "numeric",
                month: "short",
              })}{" "}
              —{" "}
              {semanaDias[6].toLocaleDateString("es-EC", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </strong>
            <div>
              <button
                className="share-agenda"
                onClick={() =>
                  compartirAgenda(
                    activas.filter(
                      (g) =>
                        g.scheduledAt.slice(0, 10) >= isoDia(semana) &&
                        g.scheduledAt.slice(0, 10) <= isoDia(semanaDias[6]),
                    ),
                    "Agenda semanal",
                  )
                }
              >
                Enviar semana
              </button>
              <button onClick={() => setSemana(inicioSemana())}>
                Esta semana
              </button>
              <button onClick={() => moverSemana(1)}>Siguiente →</button>
            </div>
          </section>
          {cargando && <p className="guide-loading" role="status">Cargando agenda de la semana…</p>}
          <section className="week-grid" aria-busy={cargando}>
            {semanaDias.map((d, i) => {
              const fecha = isoDia(d),
                items = activas
                  .filter((g) => g.scheduledAt.slice(0, 10) === fecha)
                  .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
              return (
                <div
                  className={`day-column ${fecha === isoDia(new Date()) ? "today" : ""}`}
                  key={fecha}
                >
                  <header>
                    <div>
                      <span>{dias[i]}</span>
                      <small>
                        {items.length} entrega{items.length === 1 ? "" : "s"}
                      </small>
                    </div>
                    <strong>{d.getDate()}</strong>
                  </header>
                  <button
                    className="share-day"
                    disabled={!items.length}
                    onClick={() =>
                      compartirAgenda(
                        items,
                        `${dias[i]} ${d.toLocaleDateString("es-EC", { day: "numeric", month: "long" })}`,
                      )
                    }
                  >
                    Enviar día
                  </button>
                  <div className="day-items">
                    {items.length ? (
                      items.map((g) => (
                        <article
                          className="agenda-card"
                          style={companyStyle(g.company)}
                          key={g.id}
                        >
                          <div className="compact-head">
                            <time>{g.scheduledAt.slice(11, 16)}</time>
                            <span>{g.status}</span>
                          </div>
                          <span className="agenda-label">Cliente</span>
                          <h3 className="agenda-company">{g.company}</h3>
                          <p
                            className={`agenda-boxes ${g.boxes === 0 ? "pending-boxes" : ""}`}
                          >
                            {g.boxes > 0 ? (
                              <>
                                <b>{g.boxes}</b> {g.boxes === 1 ? "caja" : "cajas"}
                              </>
                            ) : (
                              <>⚠ Cajas por confirmar</>
                            )}
                          </p>
                          <span className="agenda-label">Punto de entrega</span>
                          <h4>{g.deliveryPoint}</h4>
                          <details className="agenda-details">
                            <summary>Ver / editar</summary>
                            <code>{g.guideCode}</code>
                            {g.deliveryAddress && (
                              <small>{g.deliveryAddress}</small>
                            )}
                            {g.notes && <small>Notas: {g.notes}</small>}
                            <DatePicker
                              aria-label={`Fecha de ${g.guideCode}`}
                              tone="light"
                              compact
                              className="agenda-date"
                              value={g.scheduledAt.slice(0, 10)}
                              onChange={(v) =>
                                actualizar(g.id, {
                                  scheduledAt: `${v}T${g.scheduledAt.slice(11, 16)}`,
                                })
                              }
                            />
                            <select
                              aria-label={`Hora de ${g.guideCode}`}
                              value={g.scheduledAt.slice(11, 16)}
                              onChange={(e) => actualizar(g.id, { scheduledAt: `${g.scheduledAt.slice(0, 10)}T${e.target.value}` })}
                            >
                              {!deliveryHours.some(h => h.value === g.scheduledAt.slice(11, 16)) && <option value={g.scheduledAt.slice(11, 16)}>{g.scheduledAt.slice(11, 16)}</option>}
                              {deliveryHours.map(h => <option key={h.value} value={h.value}>{h.label}</option>)}
                            </select>
                            <select
                              aria-label={`Estado de ${g.guideCode}`}
                              value={g.status}
                              onChange={(e) =>
                                actualizar(g.id, { status: e.target.value })
                              }
                            >
                              {estados.map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </details>
                        </article>
                      ))
                    ) : (
                      <p className="day-empty">Sin entregas</p>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}
      {compartir && (
        <div className="share-backdrop" onClick={() => setCompartir(null)}>
          <section className="share-panel" onClick={(e) => e.stopPropagation()}>
            <span className="eyebrow">ENVIAR AGENDA</span>
            <h2>{compartir.titulo}</h2>
            <p>Selecciona cómo quieres compartirla.</p>
            <button onClick={abrirGmail}>Enviar por Gmail</button>
            <button onClick={copiarAgendaLink}>Compartir link</button>
            <button onClick={compartirPDF}>Compartir PDF</button>
            <button className="share-cancel" onClick={() => setCompartir(null)}>
              Cancelar
            </button>
          </section>
        </div>
      )}
      {creando && (
        <div
          className="share-backdrop"
          onClick={() => !guardando && setCreando(false)}
        >
          <form
            className="admin-guide-form"
            onSubmit={crearGuia}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-form-head">
              <div>
                <span className="eyebrow">ADMINISTRACIÓN ORIGEN</span>
                <h2>Crear guía</h2>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setCreando(false)}
              >
                ×
              </button>
            </div>
            <GuideTypePicker tone="dark" value={nueva.tipoGuia} onChange={(tipoGuia) => setNueva({ ...nueva, tipoGuia })} />
            {nueva.tipoGuia === "Devolución" && <ReturnDetailsFields tone="dark" value={nueva.devolucion} onChange={(devolucion) => setNueva({ ...nueva, devolucion })} />}
            <label>
              Empresa / cliente
              <select
                required
                value={nueva.empresa}
                onChange={(e) =>
                  setNueva({ ...nueva, empresa: e.target.value })
                }
              >
                <option value="" disabled>
                  Selecciona una opción
                </option>
                {empresas.map((x) => (
                  <option key={x}>{x}</option>
                ))}
                <option value="__puntual__">Cliente puntual</option>
              </select>
            </label>
            {nueva.empresa === "__puntual__" && (
              <label>
                Nombre del cliente puntual
                <input
                  required
                  maxLength={120}
                  value={nueva.clientePuntual}
                  onChange={(e) =>
                    setNueva({ ...nueva, clientePuntual: e.target.value })
                  }
                  placeholder="Ej. Mudanza familia Pérez"
                />
              </label>
            )}
            <div className="admin-form-grid">
              <label>
                {guideTypeLabels(nueva.tipoGuia).point}
                <input
                  required
                  value={nueva.punto}
                  placeholder={guideTypeLabels(nueva.tipoGuia).pointPlaceholder}
                  onChange={(e) =>
                    setNueva({ ...nueva, punto: e.target.value })
                  }
                />
              </label>
              <label>
                Cantidad
                <input
                  required
                  type="number"
                  min="1"
                  value={nueva.cajas}
                  onChange={(e) =>
                    setNueva({ ...nueva, cajas: e.target.value })
                  }
                />
              </label>
              <label>
                Fecha
                <DatePicker
                  aria-label="Fecha"
                  required
                  tone="light"
                  value={nueva.fecha}
                  onChange={(v) => setNueva({ ...nueva, fecha: v })}
                />
              </label>
              <label>
                {guideTypeLabels(nueva.tipoGuia).time}
                <select
                  required
                  value={nueva.bloque}
                  onChange={(e) =>
                    setNueva({ ...nueva, bloque: e.target.value })
                  }
                >
                  <option value="" disabled>
                    Selecciona
                  </option>
                  {deliveryHours.map((x) => (
                    <option key={x.value} value={x.value}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              <AddressField
                className="wide"
                label={guideTypeLabels(nueva.tipoGuia).address}
                required
                address={nueva.direccion}
                location={nueva.ubicacion}
                searchHint={nueva.punto}
                onChange={(direccion, ubicacion) => setNueva((n) => ({ ...n, direccion, ubicacion }))}
                onPick={(lugar) => setNueva((n) => (!n.punto.trim() && lugar.name ? { ...n, punto: lugar.name } : n))}
              />
              <label>
                Tipo de servicio
                <select
                  value={nueva.tipoServicio}
                  onChange={(e) =>
                    setNueva({ ...nueva, tipoServicio: e.target.value })
                  }
                >
                  <option>Supermercado</option>
                  <option>Minorista</option>
                  <option>Entrega especial</option>
                </select>
              </label>
              <label>
                Notas
                <input
                  value={nueva.notas}
                  onChange={(e) =>
                    setNueva({ ...nueva, notas: e.target.value })
                  }
                />
              </label>
            </div>
            {errorCrear && <p className="error">{errorCrear}</p>}
            <div className="admin-form-actions">
              <button
                type="button"
                onClick={() => setCreando(false)}
                disabled={guardando}
              >
                Cancelar
              </button>
              <button className="submit" disabled={guardando}>
                {guardando ? "Creando…" : "Crear guía"}
              </button>
            </div>
          </form>
        </div>
      )}
      {editando && edicion && (
        <div
          className="share-backdrop"
          onClick={() => !guardando && setEditando(null)}
        >
          <form
            className="admin-guide-form"
            onSubmit={guardarEdicion}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-form-head">
              <div>
                <span className="eyebrow">CORRECCIÓN ADMINISTRATIVA</span>
                <h2>Editar {editando.guideCode}</h2>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setEditando(null)}
              >
                ×
              </button>
            </div>
            <p className="edit-help">
              Corrige únicamente el dato equivocado. Los cambios también se
              enviarán a Google Sheets.
            </p>
            <div className="admin-form-grid edit-grid">
              <label className="wide">
                Empresa / cliente
                <input
                  required
                  maxLength={120}
                  value={edicion.company}
                  onChange={(e) =>
                    setEdicion({ ...edicion, company: e.target.value })
                  }
                />
              </label>
              <label>
                Tipo de guía
                <select
                  value={edicion.guideType}
                  onChange={(e) => setEdicion({ ...edicion, guideType: e.target.value })}
                >
                  {GUIDE_TYPES.map((type) => <option key={type} value={type}>{guideTypeLabel(type)}</option>)}
                </select>
              </label>
              {edicion.guideType === "Devolución" && (
                <ReturnDetailsFields
                  tone="dark"
                  value={{ reason: edicion.returnReason, destination: edicion.returnDestination, address: edicion.returnAddress }}
                  onChange={(v) => setEdicion({ ...edicion, returnReason: v.reason, returnDestination: v.destination, returnAddress: v.address })}
                />
              )}
              <label>
                {guideTypeLabels(edicion.guideType).point}
                <input
                  required
                  maxLength={180}
                  value={edicion.deliveryPoint}
                  onChange={(e) =>
                    setEdicion({ ...edicion, deliveryPoint: e.target.value })
                  }
                />
              </label>
              <label>
                Cajas solicitadas
                <input
                  required
                  type="number"
                  min="1"
                  value={edicion.boxes}
                  onChange={(e) =>
                    setEdicion({ ...edicion, boxes: e.target.value })
                  }
                />
              </label>
              <AddressField
                className="wide"
                label={guideTypeLabels(edicion.guideType).address}
                required
                address={edicion.deliveryAddress}
                location={edicion.deliveryLocation}
                searchHint={edicion.deliveryPoint}
                onChange={(deliveryAddress, deliveryLocation) => setEdicion((e) => (e ? { ...e, deliveryAddress, deliveryLocation } : e))}
              />
              <label>
                Fecha programada
                <DatePicker
                  aria-label="Fecha programada"
                  required
                  tone="light"
                  value={edicion.scheduledAt.slice(0, 10)}
                  onChange={(v) => setEdicion({ ...edicion, scheduledAt: `${v}T${edicion.scheduledAt.slice(11, 16)}` })}
                />
              </label>
              <label>
                {guideTypeLabels(edicion.guideType).time}
                <select
                  required
                  value={edicion.scheduledAt.slice(11, 16)}
                  onChange={(e) => setEdicion({ ...edicion, scheduledAt: `${edicion.scheduledAt.slice(0, 10)}T${e.target.value}` })}
                >
                  {!deliveryHours.some(h => h.value === edicion.scheduledAt.slice(11, 16)) && <option value={edicion.scheduledAt.slice(11, 16)}>{edicion.scheduledAt.slice(11, 16)}</option>}
                  {deliveryHours.map(h => <option key={h.value} value={h.value}>{h.label}</option>)}
                </select>
              </label>
              <label>
                Fecha y hora real de entrega
                <DatePicker
                  aria-label="Fecha y hora real de entrega"
                  withTime
                  clearable
                  tone="light"
                  placeholder="Sin registrar"
                  value={edicion.deliveredAt}
                  onChange={(v) => setEdicion({ ...edicion, deliveredAt: v })}
                />
              </label>
              <label>
                Estado
                <select
                  required
                  value={edicion.status}
                  onChange={(e) =>
                    setEdicion({ ...edicion, status: e.target.value })
                  }
                >
                  {estados.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="wide">
                Notas
                <input
                  maxLength={500}
                  value={edicion.notes}
                  onChange={(e) =>
                    setEdicion({ ...edicion, notes: e.target.value })
                  }
                />
              </label>
            </div>
            {errorEditar && <p className="error">{errorEditar}</p>}
            <div className="admin-form-actions">
              <button
                type="button"
                onClick={() => setEditando(null)}
                disabled={guardando}
              >
                Cancelar
              </button>
              <button className="submit" disabled={guardando}>
                {guardando ? "Guardando…" : "Guardar corrección"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
