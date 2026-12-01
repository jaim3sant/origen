// Carga perezosa de Google Maps JavaScript API (solo en el navegador y solo cuando
// alguien abre el selector de ubicación). Usa Places API (New).
export const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
// Los marcadores avanzados necesitan un Map ID; DEMO_MAP_ID sirve mientras no se cree uno propio.
export const GOOGLE_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";
// Centro por defecto: Guayaquil.
export const DEFAULT_CENTER = { lat: -2.170998, lng: -79.922359 };

declare global {
  interface Window {
    __origenMapsReady?: () => void;
    gm_authFailure?: () => void;
  }
}

let loading: Promise<void> | null = null;
let authFailed = false;
const authListeners = new Set<() => void>();

export function mapsAvailable() {
  return Boolean(GOOGLE_MAPS_KEY);
}

// Google llama a gm_authFailure si la clave es inválida, no tiene facturación o el
// dominio no está autorizado. El mapa se ve gris; avisamos a quien lo esté usando.
export function onMapsAuthFailure(listener: () => void) {
  if (authFailed) listener();
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function loadGoogleMaps(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Google Maps solo funciona en el navegador"));
  if ((window as { google?: { maps?: { importLibrary?: unknown } } }).google?.maps?.importLibrary) return Promise.resolve();
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error("Falta configurar NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"));
  loading ??= new Promise<void>((resolve, reject) => {
    window.gm_authFailure = () => {
      authFailed = true;
      authListeners.forEach((listener) => listener());
    };
    window.__origenMapsReady = () => resolve();
    const params = new URLSearchParams({ key: GOOGLE_MAPS_KEY, v: "weekly", loading: "async", language: "es", region: "EC", callback: "__origenMapsReady" });
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("No se pudo cargar Google Maps. Revisa tu conexión."));
    };
    document.head.appendChild(script);
  });
  return loading;
}
