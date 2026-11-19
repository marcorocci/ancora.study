import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTelemetry } from './lib/telemetry';
import './styles/index.css';

void initTelemetry();

// F-60 & F-61: registra il Service Worker unificato PWA + Web Share Target + Web Push
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root non trovato');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
