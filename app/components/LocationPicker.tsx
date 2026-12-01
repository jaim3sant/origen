"use client";
import { KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { DeliveryLocation } from "../../lib/delivery-location";
import { DEFAULT_CENTER, GOOGLE_MAP_ID, loadGoogleMaps, onMapsAuthFailure } from "../../lib/google-maps";

export type PickedPlace = { name: string; address: string; location: DeliveryLocation };
type Suggestion = { id: string; main: string; secondary: string; matches: Array<[number, number]>; prediction: google.maps.places.PlacePrediction };

function highlight(text: string, matches: Array<[number, number]>) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of matches) {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<b key={start}>{text.slice(start, end)}</b>);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts;
}

export default function LocationPicker({ initialQuery, initial, onConfirm, onClose }: {
  initialQuery: string;
  initial: DeliveryLocation | null;
  onConfirm: (place: PickedPlace) => void;
  onClose: () => void;
}) {
  const listId = useId();
  const mapEl = useRef<HTMLDivElement>(null);
  const inputEl = useRef<HTMLInputElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const marker = useRef<google.maps.marker.AdvancedMarkerElement | null>(null);
  const places = useRef<google.maps.PlacesLibrary | null>(null);
  const session = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastQuery = useRef(0);
  const [query, setQuery] = useState(initialQuery);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<PickedPlace | null>(
    initial ? { name: "", address: initialQuery, location: initial } : null,
  );
  const [adjusted, setAdjusted] = useState(false);

  // Mapa y marcador arrastrable.
  useEffect(() => {
    let cancelled = false;
    const stopAuth = onMapsAuthFailure(() => setError("Google Maps rechazó la clave de API. Revisa que esté activa, con facturación y autorizada para este dominio."));
    (async () => {
      try {
        await loadGoogleMaps();
        const [{ Map }, { AdvancedMarkerElement, PinElement }, placesLib] = await Promise.all([
          google.maps.importLibrary("maps") as Promise<google.maps.MapsLibrary>,
          google.maps.importLibrary("marker") as Promise<google.maps.MarkerLibrary>,
          google.maps.importLibrary("places") as Promise<google.maps.PlacesLibrary>,
        ]);
        if (cancelled || !mapEl.current) return;
        places.current = placesLib;
        session.current = new placesLib.AutocompleteSessionToken();
        const start = initial ? { lat: initial.lat, lng: initial.lng } : DEFAULT_CENTER;
        map.current = new Map(mapEl.current, {
          center: start, zoom: initial ? 17 : 12, mapId: GOOGLE_MAP_ID,
          clickableIcons: false, streetViewControl: false, mapTypeControl: false, fullscreenControl: false,
          gestureHandling: "greedy",
        });
        const pin = new PinElement({ background: "#1d304f", borderColor: "#0e1b34", glyphColor: "#e2d2b1" });
        marker.current = new AdvancedMarkerElement({ map: initial ? map.current : null, position: start, gmpDraggable: true, content: pin.element, title: "Arrastra para ajustar el punto exacto" });
        const moveTo = (latLng: google.maps.LatLng | null) => {
          if (!latLng) return;
          marker.current!.position = latLng;
          marker.current!.map = map.current;
          setAdjusted(true);
          setPicked((current) => ({
            name: current?.name ?? "",
            address: current?.address ?? "",
            location: { placeId: null, lat: latLng.lat(), lng: latLng.lng() },
          }));
        };
        marker.current.addListener("dragend", () => {
          const p = marker.current!.position as google.maps.LatLngLiteral | google.maps.LatLng;
          moveTo(p instanceof google.maps.LatLng ? p : new google.maps.LatLng(p));
        });
        map.current.addListener("click", (event: google.maps.MapMouseEvent) => moveTo(event.latLng));
        setReady(true);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar Google Maps.");
      }
    })();
    inputEl.current?.focus();
    inputEl.current?.select();
    return () => { cancelled = true; stopAuth(); };
    // Solo al abrir: el mapa se crea una vez por apertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sugerencias mientras se escribe (con una pequeña espera para no consultar por cada tecla).
  useEffect(() => {
    if (!ready) return;
    const text = query.trim();
    const id = ++lastQuery.current;
    const timer = setTimeout(async () => {
      if (text.length < 3) { setSuggestions([]); return; }
      try {
        const lib = places.current!;
        const { suggestions: found } = await lib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: text,
          sessionToken: session.current!,
          language: "es",
          region: "ec",
          includedRegionCodes: ["ec"],
          locationBias: map.current?.getCenter(),
        });
        if (id !== lastQuery.current) return;
        setSuggestions(found.flatMap((s) => {
          const p = s.placePrediction;
          if (!p) return [];
          const main = p.mainText?.text ?? p.text.text;
          return [{
            id: p.placeId, main, secondary: p.secondaryText?.text ?? "", prediction: p,
            matches: (p.mainText?.matches ?? []).map((m) => [m.startOffset, m.endOffset] as [number, number]),
          }];
        }));
        setActive(-1);
      } catch {
        if (id === lastQuery.current) setSuggestions([]);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, ready]);

  async function choose(s: Suggestion) {
    setOpen(false);
    setQuery(s.main);
    try {
      const place = s.prediction.toPlace();
      await place.fetchFields({ fields: ["displayName", "formattedAddress", "location"] });
      session.current = new places.current!.AutocompleteSessionToken();
      if (!place.location) throw new Error();
      const name = place.displayName ?? s.main;
      setPicked({ name, address: place.formattedAddress ?? [s.main, s.secondary].filter(Boolean).join(", "), location: { placeId: place.id, lat: place.location.lat(), lng: place.location.lng() } });
      setAdjusted(false);
      marker.current!.position = place.location;
      marker.current!.map = map.current;
      map.current!.panTo(place.location);
      map.current!.setZoom(17);
    } catch {
      setError("No se pudo obtener ese lugar. Intenta con otra sugerencia.");
    }
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") { if (open && suggestions.length) { e.stopPropagation(); setOpen(false); } return; }
    if (!suggestions.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => (a + 1) % suggestions.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a <= 0 ? suggestions.length - 1 : a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (open) choose(suggestions[Math.max(active, 0)]); }
  }

  const showList = open && suggestions.length > 0;
  return (
    <div className="location-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <section className="location-dialog" role="dialog" aria-modal="true" aria-labelledby={`${listId}-title`}>
        <header>
          <h2 id={`${listId}-title`}>Seleccionar ubicación</h2>
          <button type="button" className="location-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </header>
        <div className="location-search">
          <input
            ref={inputEl}
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            value={query}
            placeholder="Busca un lugar, empresa o dirección"
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKey}
            disabled={Boolean(error) && !ready}
          />
          {showList && (
            <ul id={listId} role="listbox" className="location-suggestions">
              {suggestions.map((s, i) => (
                <li key={s.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "active" : ""}
                  onMouseDown={(e) => { e.preventDefault(); choose(s); }} onMouseEnter={() => setActive(i)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" /></svg>
                  <span><strong>{highlight(s.main, s.matches)}</strong> <small>{s.secondary}</small></span>
                </li>
              ))}
              <li className="location-attribution" aria-hidden="true">Sugerencias de Google</li>
            </ul>
          )}
        </div>
        <div className="location-map">
          <div ref={mapEl} />
          {!ready && !error && <p className="location-map-status">Cargando mapa…</p>}
          {error && <p className="location-map-status error" role="alert">{error}</p>}
        </div>
        <p className="location-picked" aria-live="polite">
          {picked ? (
            <>
              {picked.name && <strong>{picked.name}</strong>}
              <span>{picked.address || "Punto marcado en el mapa"}</span>
              {adjusted && <small>Punto ajustado a mano: el enlace del mapa abrirá exactamente aquí.</small>}
            </>
          ) : (
            <span>Busca el lugar o toca el mapa para marcar el punto de entrega.</span>
          )}
        </p>
        <button type="button" className="location-confirm" disabled={!picked} onClick={() => picked && onConfirm(picked)}>
          Confirmar ubicación
        </button>
      </section>
    </div>
  );
}
