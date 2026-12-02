"use client";
import { useId } from "react";
import { GUIDE_TYPES, isInboundGuide } from "../../lib/guide-types";

const HINTS: Record<string, string> = {
  "Envío": "De la bodega del cliente al destino",
  "Retiro": "Del punto a la bodega del cliente",
  "Devolución": "Mercadería devuelta a la bodega",
};

export function GuideTypePicker({ value, onChange, disabled, tone = "light" }: { value: string; onChange: (value: string) => void; disabled?: boolean; tone?: "light" | "dark" }) {
  const name = useId();
  return <fieldset className={`guide-type-picker ${tone}`} disabled={disabled}>
    <legend>Tipo de guía</legend>
    <div>
      {GUIDE_TYPES.map(type => <label key={type} className={value === type ? "selected" : undefined}>
        <input type="radio" name={name} value={type} checked={value === type} onChange={() => onChange(type)} />
        <strong>{type}</strong>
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
