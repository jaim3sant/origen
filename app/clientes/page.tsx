"use client";
import { useRefreshOnReturn } from "../components/useRefreshOnReturn";
import GuideAlerts from "../components/GuideAlerts";
import LoadingScreen from "../components/LoadingScreen";
import DeliveryProof from "../components/DeliveryProof";
import { GuideTypeBadge, ReturnSummary } from "../components/GuideType";
import { guideTypeLabels } from "../../lib/guide-types";
import { googleMapsUrl } from "../../lib/delivery-location";
import { FormEvent, useEffect, useRef, useState } from "react";

type Guia = {
  id: number;
  guideCode: string | null;
  trackingToken: string | null;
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
  deliveredAt: string | null;
  notes: string;
  status: string;
  createdAt: string;
};
const noCancelables = [
  "Entregada",
  "Entrega parcial",
  "No entregada",
  "No receptada",
  "Sin disponibilidad",
  "Rechazada",
  "Cancelada",
  "Cancelación solicitada",
];

export default function Clientes() {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [empresa, setEmpresa] = useState(""),
    [guias, setGuias] = useState<Guia[]>([]),
    [cargando, setCargando] = useState(true),
    [error, setError] = useState(""),
    [editandoCajas, setEditandoCajas] = useState<number | null>(null),
    [cantidad, setCantidad] = useState("");
  const [pagina, setPagina] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 50, total: 0, totalPages: 1 });
  const [summary, setSummary] = useState({ total: 0, boxes: 0, delivered: 0 });
  const requestSequence = useRef(0);
  const cargar = async (page = pagina) => {
    const sequence = ++requestSequence.current;
    setCargando(true);
    try {
    const r = await fetch(`/api/clientes/guias?page=${page}`);
    if (sequence !== requestSequence.current) return;
    if (r.status === 401) {
      setEmpresa("");
      setGuias([]);
      setCargando(false);
      return;
    }
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "No se pudo cargar el historial. Reintenta.");
    setEmpresa(d.username ?? "");
    setGuias(d.guias ?? []);
    setSummary(d.summary);
    setPagination(d.pagination);
    if (d.pagination.page !== page) setPagina(d.pagination.page);
    setError("");
    } catch (err) {
      if (sequence === requestSequence.current) setError(err instanceof Error ? err.message : "No se pudo cargar el historial. Reintenta.");
    } finally {
      if (sequence === requestSequence.current) setCargando(false);
    }
  };
  useRefreshOnReturn(cargar, Boolean(empresa));
  useEffect(() => { cargar(); }, [pagina]);
  function cambiarPagina(page: number) {
    setEditandoCajas(null);
    setCantidad("");
    setPagina(page);
  }
  async function ingresar(e: FormEvent) {
    e.preventDefault();
    setError("");
    const r = await fetch("/api/clientes/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!r.ok) {
      const d = await r.json();
      setError(d.error || "No se pudo ingresar");
      return;
    }
    setPassword("");
    setPagina(1);
    await cargar(1);
  }
  async function salir() {
    ++requestSequence.current;
    await fetch("/api/clientes/session", { method: "DELETE" });
    setEmpresa("");
    setGuias([]);
    setPagina(1);
  }
  async function cancelar(g: Guia) {
    const mensaje =
      g.status === "Solicitada"
        ? `¿Cancelar la guía ${g.guideCode}?`
        : `La guía ${g.guideCode} ya está en proceso. ¿Enviar la solicitud de cancelación a Origen?`;
    if (!confirm(mensaje)) return;
    setError("");
    const r = await fetch("/api/clientes/guias", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: g.id }),
    });
    const d = await r.json();
    if (!r.ok) {
      setError(d.error || "No se pudo solicitar la cancelación");
      return;
    }
    await cargar();
  }
  async function confirmarCajas(e: FormEvent, g: Guia) {
    e.preventDefault();
    const boxes = Number(cantidad);
    if (!Number.isInteger(boxes) || boxes < 1) {
      setError("Ingresa una cantidad de cajas válida");
      return;
    }
    setError("");
    const r = await fetch("/api/clientes/guias", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: g.id, boxes }),
    });
    const d = await r.json();
    if (!r.ok) {
      setError(d.error || "No se pudo confirmar la cantidad");
      return;
    }
    await cargar();
    setEditandoCajas(null);
    setCantidad("");
    if (d.sheetSync === "pending")
      alert(
        "La cantidad quedó guardada y pendiente de sincronizar con Google Sheets.",
      );
  }
  if (cargando)
    return <LoadingScreen />;
  if (!empresa)
    return (
      <main className="client-shell">
        <form className="client-login" onSubmit={ingresar}>
          <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
          <span className="eyebrow">PORTAL DE CLIENTES</span>
          <h1>Historial de guías</h1>
          <p>Ingresa con el usuario y la contraseña que te entregó Origen.</p>
          <label>
            Usuario
            <input
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Tu usuario"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={120}
              autoFocus
            />
          </label>
          <label>
            Contraseña
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Tu contraseña"
              autoComplete="current-password"
              maxLength={128}
            />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="submit">Ingresar</button>
          <a href="/">Volver a solicitudes</a>
        </form>
      </main>
    );
  return (
    <main className="client-portal">
      <header className="client-topbar">
        <a href="/">
          <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
        </a>
        <div>
          <span>{empresa}</span>
          <button onClick={salir}>Cerrar sesión</button>
        </div>
      </header>
      <GuideAlerts scope="client" revision={guias.map(g => `${g.id}:${g.status}:${g.scheduledAt}`).join("|")} />
      <section className="client-title">
        <div>
          <span className="eyebrow">PORTAL DE CLIENTES</span>
          <h1>Mis guías</h1>
          <p>Historial completo de solicitudes y entregas.</p>
        </div>
        <a href="/">Nueva solicitud</a>
      </section>
      {error && <p className="client-error error" role="alert">{error} <button onClick={() => cargar()}>Reintentar</button></p>}
      <section className="client-stats">
        <div>
          <strong>{summary.total}</strong>
          <span>guías</span>
        </div>
        <div>
          <strong>{summary.boxes}</strong>
          <span>cajas solicitadas</span>
        </div>
        <div>
          <strong>
            {summary.delivered}
          </strong>
          <span>entregadas</span>
        </div>
      </section>
      <nav className="client-pagination" aria-label="Páginas del historial de guías">
        <span aria-live="polite">{pagination.total ? `${(pagination.page - 1) * pagination.pageSize + 1}–${Math.min(pagination.page * pagination.pageSize, pagination.total)} de ${pagination.total} guías` : "0 guías"}</span>
        <div>
          <span>Página {pagination.page} de {pagination.totalPages}</span>
          <button disabled={cargando || pagination.page <= 1} onClick={() => cambiarPagina(1)}>Primera</button>
          <button disabled={cargando || pagination.page <= 1} onClick={() => cambiarPagina(pagination.page - 1)}>Anterior</button>
          <button disabled={cargando || pagination.page >= pagination.totalPages} onClick={() => cambiarPagina(pagination.page + 1)}>Siguiente</button>
          <button disabled={cargando || pagination.page >= pagination.totalPages} onClick={() => cambiarPagina(pagination.totalPages)}>Última</button>
        </div>
      </nav>
      <section className="client-guides">
        {guias.length === 0 ? (
          <div className="empty">
            Todavía no existen guías registradas para esta empresa.
          </div>
        ) : (
          guias.map((g) => (
            <article key={g.id}>
              <div className="guide-priority">
                <GuideTypeBadge type={g.guideType} />
                <span className="guide-label">{guideTypeLabels(g.guideType).company}</span>
                <h2 className="guide-company">{empresa}</h2>
                <p
                  className={`guide-boxes ${g.boxes === 0 ? "pending-boxes" : ""}`}
                >
                  {g.boxes > 0 ? (
                    <>
                      <b>{g.boxes}</b> {g.boxes === 1 ? "caja" : "cajas"}
                    </>
                  ) : (
                    <>⚠ Cajas por confirmar</>
                  )}
                </p>
                {g.boxes === 0 &&
                  (editandoCajas === g.id ? (
                    <form
                      className="client-box-editor"
                      onSubmit={(e) => confirmarCajas(e, g)}
                    >
                      <label>
                        Cantidad de cajas
                        <input
                          required
                          autoFocus
                          type="number"
                          min="1"
                          value={cantidad}
                          onChange={(e) => setCantidad(e.target.value)}
                        />
                      </label>
                      <div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditandoCajas(null);
                            setCantidad("");
                          }}
                        >
                          Cancelar
                        </button>
                        <button className="confirm-boxes">Guardar</button>
                      </div>
                    </form>
                  ) : (
                    <button
                      className="edit-boxes"
                      onClick={() => {
                        setEditandoCajas(g.id);
                        setCantidad("");
                      }}
                    >
                      Confirmar cantidad de cajas
                    </button>
                  ))}
                <span className="guide-label">{guideTypeLabels(g.guideType).point}</span>
                <h3 className="guide-destination">{g.deliveryPoint}</h3>
                <ReturnSummary guide={g} />
                {g.deliveryAddress && (
                  <small>
                    Dirección: {g.deliveryAddress}{" "}
                    <a className="guide-map-link" href={googleMapsUrl(g)} target="_blank" rel="noopener noreferrer">Ver en el mapa ↗</a>
                  </small>
                )}
                <code>{g.guideCode}</code>
                {g.notes && <small>Notas: {g.notes}</small>}
              </div>
              <div className="client-guide-side">
                <strong>{g.status}</strong>
                {g.status === "Entregada" && <DeliveryProof guideCode={g.guideCode} />}
                <time>
                  Programada:{" "}
                  {new Date(g.scheduledAt).toLocaleString("es-EC", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
                {g.deliveredAt && (
                  <time>
                    Entregada:{" "}
                    {new Date(g.deliveredAt).toLocaleString("es-EC", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                )}
                {g.trackingToken && (
                  <a href={`/seguimiento?token=${g.trackingToken}`}>
                    Ver seguimiento →
                  </a>
                )}
                {!noCancelables.includes(g.status) && (
                  <button className="cancel-guide" onClick={() => cancelar(g)}>
                    {g.status === "Solicitada"
                      ? "Cancelar guía"
                      : "Solicitar cancelación"}
                  </button>
                )}
              </div>
            </article>
          ))
        )}
      </section>
    </main>
  );
}
