"use client";
import { lazy, ReactNode, Suspense, useId, useState } from "react";
import { googleMapsUrl, type DeliveryLocation } from "../../lib/delivery-location";
import { mapsAvailable } from "../../lib/google-maps";
import type { PickedPlace } from "./LocationPicker";

const LocationPicker = lazy(() => import("./LocationPicker"));

// Campo de dirección con buscador de Google Maps. Escribir a mano sigue funcionando;
// si se edita el texto después de elegir un lugar, el punto del mapa se descarta.
export default function AddressField({ label, address, location, onChange, onPick, searchHint = "", required, placeholder, className = "", maxLength = 300 }: {
  label: ReactNode;
  address: string;
  location: DeliveryLocation | null;
  onChange: (address: string, location: DeliveryLocation | null) => void;
  onPick?: (place: PickedPlace) => void;
  searchHint?: string;
  required?: boolean;
  placeholder?: string;
  className?: string;
  maxLength?: number;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const maps = mapsAvailable();
  return (
    <div className={`address-field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <div className="address-input">
        <input
          id={id}
          required={required}
          value={address}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value, null)}
          placeholder={placeholder}
        />
        {maps && (
          <button type="button" className="address-map-button" onClick={() => setPicking(true)} title="Buscar en Google Maps">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" /></svg>
            <span>{location ? "Cambiar" : "Buscar en mapa"}</span>
          </button>
        )}
      </div>
      {location && (
        <p className="address-located">
          <span>✓ Ubicación exacta en el mapa</span>
          <a href={googleMapsUrl({ deliveryAddress: address, deliveryPlaceId: location.placeId, deliveryLat: location.lat, deliveryLng: location.lng })} target="_blank" rel="noopener noreferrer">Ver</a>
          <button type="button" onClick={() => onChange(address, null)}>Quitar</button>
        </p>
      )}
      {picking && (
        <Suspense fallback={null}>
          <LocationPicker
            initialQuery={address || searchHint}
            initial={location}
            onClose={() => setPicking(false)}
            onConfirm={(place) => {
              onChange(place.address || address, place.location);
              onPick?.(place);
              setPicking(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
