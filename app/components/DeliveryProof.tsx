"use client";
import { useState } from "react";

export default function DeliveryProof({ guideCode, trackingToken }: { guideCode: string | null; trackingToken?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "ready" | "missing" | "error">("idle");
  if (!guideCode) return null;
  const url = `/api/comprobante?guia=${encodeURIComponent(guideCode)}${trackingToken ? `&token=${encodeURIComponent(trackingToken)}` : ""}`;
  async function load() {
    setState("loading");
    try {
      const r = await fetch(`${url}&info=1`);
      if (!r.ok) throw new Error();
      setState((await r.json()).available ? "ready" : "missing");
    } catch { setState("error"); }
  }
  return <details className="delivery-proof" onToggle={e => { if (e.currentTarget.open && state === "idle") void load(); }}>
    <summary>Comprobante de entrega</summary>
    {state === "loading" && <p role="status">Cargando fotografía…</p>}
    {state === "missing" && <p>Esta guía no tiene fotografía de entrega registrada.</p>}
    {state === "error" && <p role="alert">No se pudo cargar la foto. <button onClick={load}>Reintentar</button></p>}
    {state === "ready" && <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={`Foto del producto entregado · ${guideCode}`} onError={() => setState("error")} /><span>Ampliar fotografía ↗</span></a>}
  </details>;
}
