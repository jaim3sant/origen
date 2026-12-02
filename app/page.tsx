"use client";
import { deliveryHours } from "../lib/delivery-hours";
import GuideAlerts from "./components/GuideAlerts";
import LoadingScreen from "./components/LoadingScreen";
import DatePicker from "./components/DatePicker";
import AddressField from "./components/AddressField";
import { GuideTypePicker, ReturnDetailsFields } from "./components/GuideType";
import { DEFAULT_GUIDE_TYPE, DEFAULT_RETURN_DESTINATION, guideTypeLabels } from "../lib/guide-types";
import type { DeliveryLocation } from "../lib/delivery-location";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
type Pedido = {
  tipoGuia: string;
  motivoDevolucion: string;
  destinoDevolucion: string;
  direccionDestino: string;
  punto: string;
  direccion: string;
  ubicacion: DeliveryLocation | null;
  cajas: string;
  cantidadPendiente: boolean;
  fecha: string;
  bloque: string;
  notas: string;
};
type GuiaCreada = { codigo: string; token: string; empresa?: string };
const vacio = (): Pedido => ({
  tipoGuia: DEFAULT_GUIDE_TYPE,
  motivoDevolucion: "",
  destinoDevolucion: DEFAULT_RETURN_DESTINATION,
  direccionDestino: "",
  punto: "",
  direccion: "",
  ubicacion: null,
  cajas: "",
  cantidadPendiente: false,
  fecha: "",
  bloque: "",
  notas: "",
});


export default function Home() {
  const [pedidos, setPedidos] = useState<Pedido[]>([vacio()]);
  const [empresa, setEmpresa] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [cargando, setCargando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [guias, setGuias] = useState<GuiaCreada[]>([]);
  const [recientes, setRecientes] = useState<GuiaCreada[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/clientes/session")
      .then(async (r) => (r.ok ? r.json() : null))
      .then((session) => {
        if (session?.company) {
          setEmpresa(session.company);
          try {
            const guardadas = JSON.parse(
              localStorage.getItem("origen_guias") || "[]",
            ) as GuiaCreada[];
            setRecientes(
              guardadas.filter((g) => g.empresa === session.company),
            );
          } catch {}
        }
      })
      .finally(() => setCargando(false));
  }, []);
  const nombreEmpresa = empresa;
  const totalCajas = useMemo(
    () => pedidos.reduce((a, p) => a + (Number(p.cajas) || 0), 0),
    [pedidos],
  );
  const hayPendientes = useMemo(
    () => pedidos.some((p) => p.cantidadPendiente),
    [pedidos],
  );
  const actualizar = (i: number, campo: keyof Pedido, valor: string) =>
    setPedidos((actuales) =>
      actuales.map((p, idx) => (idx === i ? { ...p, [campo]: valor } : p)),
    );
  const agregar = () => setPedidos((p) => [...p, vacio()]);
  const duplicar = (i: number) =>
    setPedidos((p) => [
      ...p.slice(0, i + 1),
      { ...p[i], notas: "" },
      ...p.slice(i + 1),
    ]);
  const eliminar = (i: number) =>
    setPedidos((p) =>
      p.length === 1 ? [vacio()] : p.filter((_, idx) => idx !== i),
    );
  const creationInFlight = useRef(false);
  const creationAttempt = useRef<{ payload: string; requestId: string } | null>(null);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (creationInFlight.current) return;
    setError("");
    setGuias([]);
    if (
      !nombreEmpresa ||
      pedidos.some(
        (p) =>
          !p.punto.trim() ||
          !p.direccion.trim() ||
          (!p.cantidadPendiente && (!p.cajas || Number(p.cajas) < 1)) ||
          !p.fecha ||
          !p.bloque,
      )
    ) {
      setError(
        "Completa el destinatario, la dirección, la cantidad (o márcala por confirmar), la fecha y el horario.",
      );
      return;
    }
    creationInFlight.current = true;
    setEnviando(true);
    try {
      const pedidosListos = pedidos.map(({ fecha, bloque, ...p }) => ({
        ...p,
        fechaHora: `${fecha}T${bloque}`,
      }));
      const payload = JSON.stringify({ pedidos: pedidosListos });
      if (creationAttempt.current?.payload !== payload) creationAttempt.current = { payload, requestId: crypto.randomUUID() };
      const response = await fetch("/api/guias", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pedidos: pedidosListos, requestId: creationAttempt.current.requestId }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "No se pudo enviar la solicitud");
      const creadas = data.guias.map((g: GuiaCreada) => ({
        ...g,
        empresa: nombreEmpresa,
      }));
      creationAttempt.current = null;
      if (data.guias.some((g: { reused?: boolean }) => g.reused)) alert("Esta solicitud ya estaba registrada. Conservamos las guías existentes para evitar duplicados.");
      setGuias(creadas);
      setPedidos([vacio()]);
      const historial = [...new Map([...creadas, ...recientes].map(g => [g.codigo, g])).values()].slice(0, 30);
      setRecientes(historial);
      localStorage.setItem("origen_guias", JSON.stringify(historial));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ocurrió un error");
    } finally {
      creationInFlight.current = false;
      setEnviando(false);
    }
  }
  async function ingresar(e: FormEvent) {
    e.preventDefault();
    setError("");
    const response = await fetch("/api/clientes/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "No se pudo ingresar");
      return;
    }
    const session = await fetch("/api/clientes/session").then((r) => r.json());
    setEmpresa(session.company);
    setPassword("");
    try {
      const guardadas = JSON.parse(
        localStorage.getItem("origen_guias") || "[]",
      ) as GuiaCreada[];
      setRecientes(guardadas.filter((g) => g.empresa === session.company));
    } catch {}
  }
  async function salir() {
    await fetch("/api/clientes/session", { method: "DELETE" });
    setEmpresa("");
    setUsername("");
    setGuias([]);
    setRecientes([]);
    setPedidos([vacio()]);
  }
  if (cargando)
    return <LoadingScreen />;
  if (!empresa)
    return (
      <main className="client-shell">
        <form className="client-login" onSubmit={ingresar}>
          <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
          <span className="eyebrow">PORTAL DE CLIENTES</span>
          <h1>Nueva solicitud</h1>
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
          <a className="registration-login-link" href="/registro">¿Nuevo cliente? Completa tu registro →</a>
        </form>
      </main>
    );
  return (
    <main className="page-shell">
      <header className="brand-header">
        <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
        <div className="client-nav">
          <span>{empresa}</span>
          <a href="/clientes">Historial</a>
          <button type="button" onClick={salir}>
            Cerrar sesión
          </button>
        </div>
      </header>
      <GuideAlerts scope="client" revision={guias.map(g => g.codigo).join("|")} />
      <section className="hero">
        <h1>
          La última milla,
          <br />
          <em>bien hecha.</em>
        </h1>
      </section>
      <form className="request-card" onSubmit={enviar}>
        <div className="company-row">
          <div className="authenticated-company">
            <small>EMPRESA AUTENTICADA</small>
            <strong>{empresa}</strong>
          </div>
          <div className="summary">
            <span>{pedidos.length}</span> pedidos <b>·</b>{" "}
            {hayPendientes ? (
              <span className="summary-pending">Por confirmar</span>
            ) : (
              <>
                <span>{totalCajas}</span> cajas
              </>
            )}
          </div>
        </div>
        <div className="orders">
          {pedidos.map((p, i) => (
            <article className="order" key={i}>
              <div className="order-head">
                <strong>Pedido {String(i + 1).padStart(2, "0")}</strong>
                <div>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => duplicar(i)}
                  >
                    Duplicar
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Eliminar pedido"
                    onClick={() => eliminar(i)}
                  >
                    ×
                  </button>
                </div>
              </div>
              <GuideTypePicker tone="dark" value={p.tipoGuia} onChange={(tipo) => actualizar(i, "tipoGuia", tipo)} />
              {p.tipoGuia === "Devolución" && (
                <ReturnDetailsFields
                  tone="dark"
                  value={{ reason: p.motivoDevolucion, destination: p.destinoDevolucion, address: p.direccionDestino }}
                  onChange={(v) =>
                    setPedidos((actuales) => actuales.map((item, idx) => (idx === i ? { ...item, motivoDevolucion: v.reason, destinoDevolucion: v.destination, direccionDestino: v.address } : item)))
                  }
                />
              )}
              <div className="fields">
                <label>
                  <span className="field-label">
                    {guideTypeLabels(p.tipoGuia).point} <b>*</b>
                  </span>
                  <input
                    required
                    value={p.punto}
                    onChange={(e) => actualizar(i, "punto", e.target.value)}
                    placeholder={guideTypeLabels(p.tipoGuia).pointPlaceholder}
                  />
                </label>
                <div className="quantity-field">
                  <label>
                    <span className="field-label">
                      Cantidad de cajas {!p.cantidadPendiente && <b>*</b>}
                    </span>
                    <input
                      required={!p.cantidadPendiente}
                      disabled={p.cantidadPendiente}
                      type="number"
                      min="1"
                      inputMode="numeric"
                      value={p.cajas}
                      onChange={(e) => actualizar(i, "cajas", e.target.value)}
                      placeholder={p.cantidadPendiente ? "Por confirmar" : "0"}
                    />
                  </label>
                  <label className="pending-quantity">
                    <input
                      type="checkbox"
                      checked={p.cantidadPendiente}
                      onChange={(e) =>
                        setPedidos((actuales) =>
                          actuales.map((item, idx) =>
                            idx === i
                              ? {
                                  ...item,
                                  cantidadPendiente: e.target.checked,
                                  cajas: e.target.checked ? "" : item.cajas,
                                }
                              : item,
                          ),
                        )
                      }
                    />
                    <span>Cantidad por confirmar</span>
                  </label>
                </div>
                <label className="schedule-field">
                  <span className="field-label">
                    {guideTypeLabels(p.tipoGuia).date} <b>*</b>
                  </span>
                  <DatePicker
                    aria-label={guideTypeLabels(p.tipoGuia).date}
                    required
                    tone="light"
                    value={p.fecha}
                    onChange={(v) => actualizar(i, "fecha", v)}
                  />
                </label>
                <label className="schedule-field">
                  <span className="field-label">
                    {guideTypeLabels(p.tipoGuia).time} <b>*</b>
                  </span>
                  <select
                    required
                    value={p.bloque}
                    onChange={(e) => actualizar(i, "bloque", e.target.value)}
                  >
                    <option value="" disabled>
                      Selecciona una hora
                    </option>
                    {deliveryHours.map((b) => (
                      <option key={b.value} value={b.value}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>
                <AddressField
                  className="delivery-address"
                  label={<span className="field-label">{guideTypeLabels(p.tipoGuia).address} <b>*</b></span>}
                  required
                  address={p.direccion}
                  location={p.ubicacion}
                  searchHint={p.punto}
                  placeholder="Calle, número y referencia, o búscala en el mapa"
                  onChange={(direccion, ubicacion) =>
                    setPedidos((actuales) => actuales.map((item, idx) => (idx === i ? { ...item, direccion, ubicacion } : item)))
                  }
                  onPick={(lugar) =>
                    setPedidos((actuales) => actuales.map((item, idx) => (idx === i && !item.punto.trim() && lugar.name ? { ...item, punto: lugar.name } : item)))
                  }
                />
                <label className="notes">
                  <span className="field-label">
                    Notas adicionales <small>opcional</small>
                  </span>
                  <input
                    value={p.notas}
                    onChange={(e) => actualizar(i, "notas", e.target.value)}
                    placeholder="Contacto, ingreso u otra indicación"
                  />
                </label>
              </div>
              {p.fecha && p.bloque && (
                <div className="schedule-confirmation">
                  <span>Entrega solicitada</span>
                  <strong>
                    {new Date(`${p.fecha}T12:00:00`).toLocaleDateString(
                      "es-EC",
                      { weekday: "long", day: "numeric", month: "long" },
                    )}
                    , a las {deliveryHours.find((b) => b.value === p.bloque)?.label}
                  </strong>
                </div>
              )}
            </article>
          ))}
        </div>
        <button type="button" className="add-button" onClick={agregar}>
          ＋ Agregar otro pedido
        </button>
        {error && <p className="error" role="alert">{error}</p>}
        {guias.length > 0 && (
          <div className="success">
            <strong>¡Solicitud recibida!</strong>
            <p>Generamos {guias.length} guías:</p>
            <div className="created-guides">
              {guias.map((g) => (
                <a key={g.codigo} href={`/seguimiento?token=${g.token}`}>
                  <code>{g.codigo}</code>
                  <span>Ver seguimiento →</span>
                </a>
              ))}
            </div>
          </div>
        )}
        <div className="submit-row">
          <button className="submit" disabled={enviando}>
            {enviando
              ? "Enviando…"
              : `Enviar ${pedidos.length} ${pedidos.length === 1 ? "solicitud" : "solicitudes"}`}
          </button>
        </div>
      </form>
      {recientes.length > 0 && (
        <section className="recent-card">
          <h2>Mis solicitudes recientes</h2>
          <div>
            {recientes.map((g) => (
              <a key={g.token} href={`/seguimiento?token=${g.token}`}>
                <span>
                  <strong>{g.codigo}</strong>
                  <small>{g.empresa}</small>
                </span>
                <b>Ver estado →</b>
              </a>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
