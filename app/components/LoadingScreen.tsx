// Pantalla de espera con el logo, compartida por el panel, el portal y la vista del chofer.
export default function LoadingScreen({ message = "Cargando…", error = "", onRetry }: {
  message?: string;
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <main className="loading-screen" aria-busy={!error}>
      <img src="/brand/origen-logo-transparent.png" alt="Origen Logistics" />
      {error ? (
        <>
          <p role="alert">{error}</p>
          {onRetry && <button type="button" onClick={onRetry}>Reintentar</button>}
        </>
      ) : (
        <>
          <span className="loading-bar" aria-hidden="true" />
          <p role="status">{message}</p>
        </>
      )}
    </main>
  );
}
