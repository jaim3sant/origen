"use client";
import { useState } from "react";

export default function DeliveryProof({ guideCode, trackingToken }: { guideCode: string | null; trackingToken?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "ready" | "missing" | "error">("idle");
  const [count, setCount] = useState(0);
  if (!guideCode) return null;
  const url = `/api/comprobante?guia=${encodeURIComponent(guideCode)}${trackingToken ? `&token=${encodeURIComponent(trackingToken)}` : ""}`;
  async function load() {
    setState("loading");
    try {
      const r = await fetch(`${url}&info=1`);
      if (!r.ok) throw new Error();
      const info = await r.json();
      setCount(info.available ? Math.max(1, Number(info.count) || 1) : 0);
      setState(info.available ? "ready" : "missing");
    } catch { setState("error"); }
  }
  const photos = Array.from({ length: count }, (_, i) => `${url}&foto=${i + 1}`);
  return <details className="delivery-proof" onToggle={e => { if (e.currentTarget.open && state === "idle") void load(); }}>
    <summary>Comprobante de entrega{state === "ready" && count > 1 ? ` · ${count} fotos` : ""}</summary>
    {state === "loading" && <p role="status">Cargando fotografías…</p>}
    {state === "missing" && <p>Esta guía no tiene fotografía de entrega registrada.</p>}
    {state === "error" && <p role="alert">No se pudieron cargar las fotos. <button onClick={load}>Reintentar</button></p>}
    {state === "ready" && <div className={count > 1 ? "delivery-proof-grid" : undefined}>
      {photos.map((src, i) => <a key={src} href={src} target="_blank" rel="noopener noreferrer">
        <img src={src} alt={`Foto ${i + 1} de ${count} del producto entregado · ${guideCode}`} loading="lazy" onError={() => setState("error")} />
        <span>{count > 1 ? `Ampliar foto ${i + 1} ↗` : "Ampliar fotografía ↗"}</span>
      </a>)}
    </div>}
  </details>;
}
