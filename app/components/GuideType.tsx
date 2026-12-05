"use client";
import { useId } from "react";
import { GUIDE_TYPES, RETURN_DESTINATIONS, RETURN_REASONS, RETURN_REASON_LABELS, guideTypeLabel, isInboundGuide, returnSummary } from "../../lib/guide-types";

const HINTS: Record<string, string> = {
  "Envío": "Entrega o retiro normal",
  "Devolución": "Retiro de mercadería rechazada, caducada o dañada",
};

export function GuideTypePicker({ value, onChange, disabled, tone = "light" }: { value: string; onChange: (value: string) => void; disabled?: boolean; tone?: "light" | "dark" }) {
  const name = useId();
  return <fieldset className={`guide-type-picker ${tone}`} disabled={disabled}>
    <legend>Tipo de guía</legend>
    <div>
      {GUIDE_TYPES.map(type => <label key={type} className={value === type ? "selected" : undefined}>
        <input type="radio" name={name} value={type} checked={value === type} onChange={() => onChange(type)} />
        <strong>{guideTypeLabel(type)}</strong>
        <small>{HINTS[type]}</small>
      </label>)}
    </div>
  </fieldset>;
}

// Solo se marca lo que no es un envío normal, para no llenar las listas de etiquetas.
export function GuideTypeBadge({ type }: { type: string | null | undefined }) {
  if (!isInboundGuide(type)) return null;
  return <span className="guide-type-badge" data-type={type}>{type}</span>;
}

export type ReturnFields = { reason: string; destination: string; address: string };

// Motivo y destino de una devolución. Desechar solo se ofrece por descarte (Caducados).
export function ReturnDetailsFields({ value, onChange, disabled, tone = "light" }: { value: ReturnFields; onChange: (value: ReturnFields) => void; disabled?: boolean; tone?: "light" | "dark" }) {
  const name = useId();
  const set = (patch: Partial<ReturnFields>) => {
    const next = { ...value, ...patch };
    if (next.destination === "Desechar" && next.reason !== "Caducados") next.destination = "Bodega del cliente";
    onChange(next);
  };
  return <fieldset className={`return-details ${tone}`} disabled={disabled}>
    <legend>Devolución</legend>
    <div className="return-reasons" role="radiogroup" aria-label="Motivo de la devolución">
      {RETURN_REASONS.map(reason => <label key={reason} className={value.reason === reason ? "selected" : undefined}>
        <input type="radio" name={name} value={reason} required checked={value.reason === reason} onChange={() => set({ reason })} />
        {RETURN_REASON_LABELS[reason]}
      </label>)}
    </div>
    <label className="return-destination">
      <span>¿A dónde va la mercadería?</span>
      <select value={value.destination} onChange={e => set({ destination: e.target.value })}>
        {RETURN_DESTINATIONS.map(destination => <option key={destination} value={destination} disabled={destination === "Desechar" && value.reason !== "Caducados"}>
          {destination === "Desechar" ? "Desechar (solo por descarte)" : destination}
        </option>)}
      </select>
    </label>
    {value.destination === "Otra dirección" && <label className="return-address">
      <span>Dirección de destino</span>
      <input required maxLength={300} value={value.address} onChange={e => set({ address: e.target.value })} placeholder="Sucursal o dirección donde se deja la mercadería" />
    </label>}
    {value.destination === "Desechar" && <p className="return-note">Origen desecha la mercadería. El chofer deberá subir fotos como constancia.</p>}
  </fieldset>;
}

// Motivo y destino en una línea, para tarjetas y detalles.
export function ReturnSummary({ guide }: { guide: Parameters<typeof returnSummary>[0] }) {
  const summary = returnSummary(guide);
  if (!summary) return null;
  return <p className="return-summary"><strong>{summary.reason}</strong> · {summary.destination}</p>;
}
