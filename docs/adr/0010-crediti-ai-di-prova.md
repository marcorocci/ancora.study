# ADR 0010 — Crediti AI di prova una tantum con tetti (Fase 19)

- **Stato:** Approvato (8 dicembre 2026)
- **Requisiti:** `F-190`, `F-191`, `F-192`, `F-193` (e aggiornamento `F-48`, `F-155`, tabella Free in `docs/SPEC.md`)
- **Piano di riferimento:** `docs/crediti-ai-prova.md`

## Contesto

Dalla review critica del percorso di primo ingresso (`docs/REVIEW-CRITICA.md` §3.1) è emerso che un nuovo utente Free, dopo registrazione, verifica email e caricamento del primo contenuto, arriva al lettore e trova tutti i pulsanti AI disabilitati dietro la richiesta di una chiave API BYOK. Finché il Piano Pro non è acquistabile (o per chi vuole provare l'app prima di pagare/configurare una chiave), il valore principale di Ancora non è sperimentabile.

Al tempo stesso, offrire crediti AI a carico della piattaforma ad account gratuiti introduce rischi concreti: abusi automatizzati, ricreazione di account dopo cancellazione (`F-04`), alias Gmail (`+tag` / punti), esaurimento del credit limit OpenRouter condiviso con gli utenti Pro e spesa fuori controllo.

## Decisione

1. **Ledger trial separato dal Piano Pro (`V17__free_trial_ai_credits.sql`):**
   - `trial_ai_wallets` (indicizzato su `email_hmac` univoco e `user_id` nullable con `ON DELETE SET NULL`), `trial_ai_reservations` (`user_id ON DELETE SET NULL`, con `day_bucket_key` e `month_bucket_key` memorizzati sulla prenotazione) e `trial_ai_global_buckets` (una riga per giorno UTC e una per mese UTC).
   - `ai_requests.billing_source` esteso con `'free_trial'`.
   - Separare completamente le tabelle garantisce l'isolamento assoluto: nessun lock, errore o tetto globale del trial può impattare utenti Pro (`pro_included`) o BYOK.

2. **Quattro livelli di protezione e fail-closed:**
   - Email verificata obbligatoria (`email_verified_at IS NOT NULL`, coerente con `F-01`).
   - Tetto una tantum per account (`FREE_TRIAL_AI_BUDGET_MICROS=150000`, pari a `0,15 $`), tetto giornaliero per utente (`20` azioni/giorno UTC, rimborsato se errore esterno a `0` token) e concorrenza massima `1`.
   - Tetto globale giornaliero (`2,00 $`) e mensile (`20,00 $`) applicato atomicamente con ordine di lock deterministico `trial_ai_reservations -> trial_ai_wallets -> trial_ai_global_buckets (day) -> trial_ai_global_buckets (month)`.
   - Kill-switch `FREE_TRIAL_AI_ENABLED=false` di default in `application.yml` (fail-closed sulle nuove prenotazioni; chiusure `settleText`, cleanup prenotazioni scadute e purge GDPR girano sempre anche a flag spento).
   - Chiave OpenRouter dedicata opzionale `FREE_TRIAL_AI_OPENROUTER_API_KEY` con ripiego su `PRO_AI_OPENROUTER_API_KEY`.

3. **Anti-ricreazione account e anti-alias Gmail nel rispetto del GDPR:**
   - `email_hmac = HMAC-SHA256(MASTER_ENCRYPTION_KEY, "ancora-trial-email-v1:" + canonicalEmail)` con normalizzazione canonica (per `gmail.com`/`googlemail.com` rimozione `.` e `+tag`).
   - Su eliminazione account (`F-04`), `user_id` diventa `NULL` e `retention_until = NOW() + 365 giorni`; `InactiveAccountService` rimuove definitivamente i wallet orfani scaduti.
   - Se due account attivi in parallelo condividono lo stesso `email_hmac`, il secondo riceve `status = already_claimed` con contatori azzerati (zero leak cross-account) e `402 trial-ai-budget-exceeded`.
   - Informativa privacy di app e landing aggiornata esplicitamente (OpenRouter per prova gratuita; legittimo interesse art. 6.1.f GDPR per la conservazione 12 mesi dell'impronta HMAC).

4. **Esclusioni e contenimento overrun:**
   - Escluse le trascrizioni audio (restano Pro/BYOK) e la traduzione rapida (resta LibreTranslate gratuito, `SPEC.md:845`).
   - Whitelist trial limitata a modelli leggeri (`openai/gpt-4o-mini`, `google/gemini-2.0-flash-001`) con `maxTokens <= 2.000`.
   - Scrittura in `ai_requests` eseguita in transazione `REQUIRES_NEW` separata (`AiUsageRequestWriter`) con gestione interna di `DataIntegrityViolationException`, per impedire lo stato `25P02` (rollback-only) se `deleteAccount` avviene durante una richiesta AI in `@Transactional`.

5. **Impatto sul bundle iniziale (`NF-20`):**
   - `ReaderPage` (`AiPanel`, `StudioWorkspacePanel`, `MediaReaderView`) e `AdminPage` sono lazy; nel bundle iniziale entrano solo le poche chiavi IT/EN e i campi leggeri in `aiApi.ts` / `PlanAndBillingSection.tsx` (rimanendo `<= 200,0 KB` gzip).

## Conseguenze

- **Positive:** un nuovo utente verificato sperimenta subito tutto il ciclo Studio/Tutor/Feynman/Capitoli senza barriera tecnica, con spesa massima mensile garantita e zero impatto su Pro e BYOK.
- **Trade-off:** manteniamo un'impronta pseudonimizzata dell'email per 12 mesi dopo l'eliminazione dell'account (dichiarata in privacy policy) e gestiamo un secondo ledger leggero parallelo al Pro.
