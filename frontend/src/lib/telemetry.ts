/**
 * Telemetria opzionale self-hosted:
 * - GlitchTip compatibile Sentry (NF-43), caricato in modo asincrono solo se VITE_GLITCHTIP_DSN è presente
 * - Umami senza cookie (NF-44), caricato solo se VITE_UMAMI_SCRIPT_URL e VITE_UMAMI_WEBSITE_ID sono presenti
 * Nessun contenuto di libri, trascrizioni o query viene mai inviato (NF-12).
 */
export async function initTelemetry(): Promise<void> {
  const dsn = import.meta.env.VITE_GLITCHTIP_DSN?.trim();
  if (dsn) {
    const Sentry = await import('@sentry/browser');
    Sentry.init({
      dsn,
      environment: import.meta.env.VITE_APP_ENV ?? 'production',
      sendDefaultPii: false,
      beforeSend(event) {
        if (event.request) {
          delete event.request.data;
          delete event.request.cookies;
          delete event.request.query_string;
          if (event.request.headers) {
            delete event.request.headers.Authorization;
            delete event.request.headers.Cookie;
          }
        }
        return event;
      },
    });
  }

  const umamiUrl = import.meta.env.VITE_UMAMI_SCRIPT_URL?.trim();
  const umamiWebsiteId = import.meta.env.VITE_UMAMI_WEBSITE_ID?.trim();
  if (umamiUrl && umamiWebsiteId && typeof document !== 'undefined') {
    const existing = document.querySelector('script[data-ancora-umami="true"]');
    if (!existing) {
      const script = document.createElement('script');
      script.defer = true;
      script.src = umamiUrl;
      script.dataset.websiteId = umamiWebsiteId;
      script.dataset.doNotTrack = 'true';
      script.dataset.ancoraUmami = 'true';
      document.head.appendChild(script);
    }
  }
}
