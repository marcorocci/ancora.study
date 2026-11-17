# ADR 0001 — Struttura monorepo e scelte delle fondamenta (Fase 0)

- **Stato:** Approvato
- **Data:** 2026-11-17
- **Requisiti correlati:** `NF-01`, `NF-06`, `NF-12`, `NF-20`, `NF-23`, `NF-30`, `NF-31`, `NF-32`, `NF-33`, `NF-41`, `NF-42`, `NF-43`, `NF-44`, `NF-45`

## Contesto

Ancora richiede un ciclo integrato di sviluppo, test e rilascio sulla VPS esistente in UE (6 core, 12 GB RAM, Apache già presente con altri virtual host) mantenendo rigorosi vincoli di banda (`<= 200 KB` JS iniziale compresso), privacy dei contenuti utente, accessibilità mobile-first e semplicità operativa (`docker compose up -d`).

## Decisioni

1. **Monorepo a quattro aree (`backend/`, `frontend/`, `infra/`, `docs/`):**
   - Consente al frontend di importare direttamente i token approvati da `docs/design/tokens.json` senza duplicazioni e garantisce che ogni modifica a codice, infrastruttura e manuale VPS (`docs/MANUALE-VPS.md`) viaggi nello stesso commit.
2. **Un solo artefatto Spring Boot per `api` e `worker`:**
   - Stessa immagine Docker avviata con `SPRING_PROFILES_ACTIVE=api` o `worker`, riducendo spazio disco, tempi di build e divergenze di dipendenze.
3. **Storage S3 con Garage dietro `files.ancora.study`:**
   - Esposto in locale su `127.0.0.1:3900` e servito in HTTPS tramite Apache (`AllowEncodedSlashes NoDecode`, `nocanon`, supporto `Range` / `206 Partial Content`) per non far transitare PDF, EPUB e video dall'API Java.
4. **Token CSS generati da `docs/design/tokens.json` e cambio tema istantaneo:**
   - Uno script pre-build (`frontend/scripts/sync-tokens-css.mjs`) genera le variabili CSS per `:root` e `.dark` direttamente da `tokens.json`; `tailwind.config.ts` legge lo stesso file. Durante il cambio tema le transizioni CSS vengono sospese per un singolo frame, evitando stati intermedi a basso contrasto e rispettando WCAG 2.1 AA (`NF-31`).
5. **Telemetria opzionale e rispettosa della privacy (`NF-12`, `NF-43`, `NF-44`):**
   - Sia sul backend che sul frontend GlitchTip rimuove sempre corpo delle richieste, query string, cookie e header sensibili prima dell'invio; sul frontend l'SDK Sentry viene caricato con `import()` dinamico solo se `VITE_GLITCHTIP_DSN` è valorizzato, preservando il budget JS iniziale (`NF-20`).
