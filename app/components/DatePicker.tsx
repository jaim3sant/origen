"use client";
import { KeyboardEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Selector de fecha propio, en español y con la semana empezando el lunes.
// Recibe y entrega el mismo formato que <input type="date"> ("AAAA-MM-DD"),
// o "AAAA-MM-DDTHH:mm" con withTime, así que reemplaza al campo nativo sin
// cambiar cómo se guardan los datos.

const DIAS = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const pad = (n: number) => String(n).padStart(2, "0");
const aTexto = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const desdeTexto = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const sumar = (d: Date, dias: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + dias);
const mismoDia = (a: Date | null, b: Date | null) => !!a && !!b && aTexto(a) === aTexto(b);
const horaActual = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

type Props = {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  clearable?: boolean;
  withTime?: boolean;
  placeholder?: string;
  tone?: "dark" | "light";
  compact?: boolean;
  className?: string;
  "aria-label"?: string;
};

export default function DatePicker({
  value, onChange, min, max, required, disabled, clearable, withTime,
  placeholder = "Elegir fecha", tone = "dark", compact, className = "", ...rest
}: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [abierto, setAbierto] = useState(false);
  const seleccion = desdeTexto(value);
  const hora = withTime ? (value.slice(11, 16) || "") : "";
  const [foco, setFoco] = useState<Date>(() => seleccion ?? new Date());
  const [sheet, setSheet] = useState(false);
  const minimo = min ? desdeTexto(min) : null;
  const maximo = max ? desdeTexto(max) : null;
  const fueraDeRango = useCallback((d: Date) => (!!minimo && aTexto(d) < aTexto(minimo)) || (!!maximo && aTexto(d) > aTexto(maximo)), [minimo, maximo]);

  // En pantallas chicas el calendario sale como hoja desde abajo; si no, junto al campo.
  const ubicar = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect(), el = panel.current;
    if (!r || !el || el.classList.contains("sheet")) return;
    const ancho = el.offsetWidth, alto = el.offsetHeight;
    const abajo = r.bottom + 8 + alto <= window.innerHeight || r.top < alto + 16;
    el.style.top = `${abajo ? r.bottom + 8 : r.top - alto - 8}px`;
    el.style.left = `${Math.min(Math.max(8, r.left), window.innerWidth - ancho - 8)}px`;
  }, []);

  function abrir() {
    if (disabled) return;
    setFoco(seleccion ?? (minimo && fueraDeRango(new Date()) ? minimo : new Date()));
    setSheet(window.innerWidth < 560);
    setAbierto(true);
  }
  const cerrar = useCallback((devolverFoco = true) => {
    setAbierto(false);
    if (devolverFoco) trigger.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!abierto) return;
    ubicar();
    const enCambio = () => ubicar();
    window.addEventListener("resize", enCambio);
    window.addEventListener("scroll", enCambio, true);
    return () => { window.removeEventListener("resize", enCambio); window.removeEventListener("scroll", enCambio, true); };
  }, [abierto, ubicar]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !trigger.current?.contains(t)) cerrar(false);
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [abierto, cerrar]);

  // Lleva el foco al día activo cada vez que cambia (teclado o cambio de mes).
  useEffect(() => {
    if (!abierto) return;
    panel.current?.querySelector<HTMLButtonElement>(`[data-dia="${aTexto(foco)}"]`)?.focus({ preventScroll: true });
  }, [abierto, foco]);

  function elegir(d: Date) {
    if (fueraDeRango(d)) return;
    if (withTime) {
      onChange(`${aTexto(d)}T${hora || horaActual()}`);
      setFoco(d);
    } else {
      onChange(aTexto(d));
      cerrar();
    }
  }

  function teclas(e: KeyboardEvent<HTMLDivElement>) {
    const mover: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cerrar(); return; }
    if (!(e.target as HTMLElement).dataset.dia) return;
    if (e.key in mover) { e.preventDefault(); setFoco((f) => sumar(f, mover[e.key])); }
    else if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); setFoco((f) => new Date(f.getFullYear(), f.getMonth() + (e.key === "PageUp" ? -1 : 1), Math.min(f.getDate(), 28))); }
    else if (e.key === "Home") { e.preventDefault(); setFoco((f) => sumar(f, -((f.getDay() + 6) % 7))); }
    else if (e.key === "End") { e.preventDefault(); setFoco((f) => sumar(f, 6 - ((f.getDay() + 6) % 7))); }
  }

  const inicioMes = new Date(foco.getFullYear(), foco.getMonth(), 1);
  const primero = sumar(inicioMes, -((inicioMes.getDay() + 6) % 7));
  const dias = Array.from({ length: 42 }, (_, i) => sumar(primero, i));
  const hoy = new Date();
  const cambiarMes = (n: number) => setFoco((f) => new Date(f.getFullYear(), f.getMonth() + n, Math.min(f.getDate(), 28)));

  const texto = seleccion
    ? seleccion.toLocaleDateString("es-EC", compact || withTime ? { day: "numeric", month: "short", year: "numeric" } : { weekday: "short", day: "numeric", month: "short", year: "numeric" }) + (hora ? ` · ${hora}` : "")
    : placeholder;

  const atajos = [
    { etiqueta: "Hoy", fecha: hoy },
    { etiqueta: "Mañana", fecha: sumar(hoy, 1) },
  ].filter((a) => !fueraDeRango(a.fecha));

  return (
    <span className={`date-picker ${tone} ${compact ? "compact" : ""} ${className}`}>
      <button
        ref={trigger}
        type="button"
        className={`date-picker-trigger ${seleccion ? "" : "empty"}`}
        aria-haspopup="dialog"
        aria-expanded={abierto}
        aria-controls={abierto ? `${id}-panel` : undefined}
        aria-label={`${rest["aria-label"] ? `${rest["aria-label"]}: ` : ""}${seleccion ? texto : placeholder}`}
        disabled={disabled}
        onClick={() => (abierto ? cerrar() : abrir())}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" /></svg>
        <span>{texto}</span>
      </button>
      {required && (
        <input
          className="date-picker-native"
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          onFocus={() => { trigger.current?.focus(); abrir(); }}
        />
      )}
      {abierto && createPortal(
        <>
          {sheet && <div className="date-picker-backdrop" onPointerDown={() => cerrar(false)} />}
          <div
            ref={panel}
            id={`${id}-panel`}
            role="dialog"
            aria-modal={sheet ? true : undefined}
            aria-label={withTime ? "Elegir fecha y hora" : "Elegir fecha"}
            className={`date-picker-panel ${sheet ? "sheet" : ""}`}
            onKeyDown={teclas}
          >
            <div className="date-picker-head">
              <button type="button" aria-label="Mes anterior" onClick={() => cambiarMes(-1)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
              </button>
              <strong aria-live="polite">{MESES[foco.getMonth()]} {foco.getFullYear()}</strong>
              <button type="button" aria-label="Mes siguiente" onClick={() => cambiarMes(1)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
              </button>
            </div>
            <div className="date-picker-grid" role="grid" aria-label={`${MESES[foco.getMonth()]} ${foco.getFullYear()}`}>
              <div role="row" className="date-picker-weekdays">
                {DIAS.map((d) => <span role="columnheader" key={d}>{d}</span>)}
              </div>
              {Array.from({ length: 6 }, (_, fila) => (
                <div role="row" key={fila}>
                  {dias.slice(fila * 7, fila * 7 + 7).map((d) => {
                    const fuera = d.getMonth() !== foco.getMonth();
                    const bloqueado = fueraDeRango(d);
                    const activo = mismoDia(d, foco);
                    return (
                      <span role="gridcell" key={aTexto(d)} aria-selected={mismoDia(d, seleccion)}>
                        <button
                          type="button"
                          data-dia={aTexto(d)}
                          tabIndex={activo ? 0 : -1}
                          disabled={bloqueado}
                          className={[
                            "date-picker-day",
                            fuera && "outside",
                            mismoDia(d, hoy) && "today",
                            mismoDia(d, seleccion) && "selected",
                          ].filter(Boolean).join(" ")}
                          aria-label={d.toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                          aria-current={mismoDia(d, hoy) ? "date" : undefined}
                          onClick={() => elegir(d)}
                        >
                          {d.getDate()}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            {withTime && (
              <div className="date-picker-time">
                <span>Hora</span>
                <select aria-label="Hora" value={hora.slice(0, 2)} disabled={!seleccion} onChange={(e) => onChange(`${value.slice(0, 10)}T${e.target.value}:${hora.slice(3, 5) || "00"}`)}>
                  {!hora && <option value="">--</option>}
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={pad(h)}>{pad(h)}</option>)}
                </select>
                <b>:</b>
                <select aria-label="Minutos" value={hora.slice(3, 5)} disabled={!seleccion} onChange={(e) => onChange(`${value.slice(0, 10)}T${hora.slice(0, 2) || "12"}:${e.target.value}`)}>
                  {!hora && <option value="">--</option>}
                  {Array.from({ length: 60 }, (_, m) => <option key={m} value={pad(m)}>{pad(m)}</option>)}
                </select>
              </div>
            )}
            <div className="date-picker-foot">
              {atajos.map((a) => (
                <button type="button" key={a.etiqueta} onClick={() => elegir(a.fecha)}>{a.etiqueta}</button>
              ))}
              {clearable && value && (
                <button type="button" className="clear" onClick={() => { onChange(""); cerrar(); }}>Borrar</button>
              )}
              {withTime && (
                <button type="button" className="done" onClick={() => cerrar()}>Listo</button>
              )}
            </div>
          </div>
        </>,
        document.body,
      )}
    </span>
  );
}
