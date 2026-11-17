import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTelemetry } from './lib/telemetry';
import './styles/index.css';

void initTelemetry();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root non trovato');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
