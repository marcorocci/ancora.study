# ADR 0005 — Piano Pro chiavi-in-mano: Paddle Billing v2 e Portafoglio AI incluso (Fase 15)

- **Stato:** Approvato
- **Data:** 2026-11-26
- **Piano di riferimento:** [`docs/pro.md`](../pro.md)
- **Requisiti correlati:** `F-150`–`F-157` (definiti in `SPEC.md`, sezione «Piano Pro»), `F-04`, `F-05`, `F-08`, `F-47`, `F-48`, `F-72`, `F-74`, `F-75`, `F-90`, `F-94`, `NF-03`, `NF-04`, `NF-06`, `NF-07`, `NF-10`, `NF-12`, `NF-13`, `NF-20`, `NF-30`–`NF-33`, `NF-42`

## Contesto

Gli studenti meno tecnici vogliono più spazio (`30 GB` documenti / `50 GB` media) e usare Tutor, Studio AI, Capitoli e trascrizioni **senza creare chiavi API**. Serve un incasso conforme all'IVA UE senza gestire direttamente dati di carta, e un'AI inclusa con costi prevedibili e protetti dagli abusi, mantenendo il BYOK pienamente compatibile e lo zero lock-in al downgrade.

## Decisioni

1. **Merchant of Record: Paddle Billing API v2 dietro `BillingProvider`.**
   - Tre implementazioni selezionate da `BILLING_PROVIDER`: `paddle` (sandbox/live), `mock` (sviluppo/E2E, firma webhook sintetici con lo stesso HMAC di Paddle) e `disabled` (checkout spento, ma entitlement, grant Admin e AI Pro restano attivi).
   - **Fail-closed:** l'avvio fallisce con `IllegalStateException` se `BILLING_PROVIDER=mock` e `APP_ENV=production`, o se il provider è sconosciuto.
   - Checkout tramite `POST /transactions` con `custom_data.user_id`; Customer Portal con `POST /customers/{id}/portal-sessions`; cancellazione immediata `POST /subscriptions/{id}/cancel` con `effective_from: "immediately"` usata solo dall'eliminazione account (`F-04`).
   - `Paddle.js` non è una dipendenza npm: viene iniettato on-demand solo sulla rotta lazy `/billing/checkout`, che funge anche da **Default Payment Link** ed è raggiungibile senza sessione (i link nelle email Paddle funzionano anche da disconnessi grazie a `GET /api/v1/billing/public-config`, che espone solo il token client pubblico).

2. **Webhook sicuri, idempotenti e ordinati (`BillingWebhookService`).**
   - Firma `Paddle-Signature: ts=…;h1=…` verificata sui **byte grezzi** (HMAC-SHA256, confronto a tempo costante, più `h1` per la rotazione dei segreti, finestra anti-replay `300 s`).
   - Deduplicazione su `billing_webhook_events(provider, event_id)` **nella stessa transazione dell'elaborazione**: se l'elaborazione fallisce la riga non resta registrata e il retry di Paddle viene rielaborato invece di essere scartato come duplicato.
   - Eventi più vecchi di `last_event_occurred_at` vengono ignorati (protezione fuori ordine).
   - I rimborsi Paddle nascono `pending_approval`: il Pass viene revocato solo su `adjustment.created`/`adjustment.updated` con `status = approved`.

3. **Unica sorgente di verità per piano e quote (`BillingEntitlementService`).**
   - `billing_subscriptions` contiene abbonamenti ricorrenti, Pass Sessione (una riga per acquisto, così ogni rimborso revoca solo la propria transazione) e grant `admin_comp`.
   - Precedenza deterministica `admin_comp > pro_annual > pro_monthly > session_pass_90d`; scadenza effettiva = massima tra gli entitlement attivi (nessuna se ce n'è uno senza termine).
   - `past_due` mantiene il Pro per `72 h` da `past_due_since`.
   - Downgrade `Pro → Free`: `last_active_at = now`, `inactivity_warned_at = null` (`F-08`), nessun contenuto bloccato; solo i nuovi upload oltre quota Free vengono rifiutati.
   - Backfill V13: gli account già `plan = 'pro'` ricevono anche la riga `admin_comp` sorgente, altrimenti il primo ricalcolo li riporterebbe a Free.

4. **Portafoglio AI incluso (`ProAiBudgetService`).**
   - Ciclo rolling di 30 giorni ancorato all'entitlement in vigore; budget e minuti di trascrizione configurabili (`2,50 $` e `180 min` di default).
   - Prenotazione pre-volo e chiusura post-volo in transazioni `REQUIRES_NEW` con `SELECT … FOR UPDATE` sulla riga del ciclo; costi calcolati solo lato server dalla whitelist (`micro-USD`).
   - Limite di **richieste testuali** simultanee per utente (`2`): le prenotazioni di trascrizione (TTL `45 min`) non contano, altrimenti due audio in coda bloccherebbero il Tutor.
   - Le prenotazioni orfane scadono dopo `10 min` (job ogni 5 minuti); un `settle` tardivo su prenotazione già scaduta addebita comunque il costo reale.
   - Ogni `ResolvedKey` dei crediti Pro viene chiuso da `recordRequest(…, ResolvedKey, …)` in tutti i rami (successo, stop, errore, risposta vuota); le validazioni avvengono **prima** della prenotazione.

5. **Coesistenza BYOK (`AiKeyAndUsageService`).**
   - Utente Free → percorso BYOK identico a prima (`422 ai-key-missing`, `F-48`; `422 openai-key-required`, `F-75`).
   - Provider BYOK esplicito → sempre BYOK. Pseudo-provider `pro` o nessun provider → crediti Pro secondo `ai_billing_mode` (`auto` con fallback BYOK su budget/concorrenza esauriti, `pro_included`, `byok`).
   - La chiave master non lascia mai il server; `ResolvedKey.toString()` oscura la chiave.

## Conseguenze

- Nessun dato di carta tocca Ancora; IVA e fatture sono responsabilità di Paddle.
- Il costo AI per utente è limitato dal budget del ciclo e, come seconda difesa, dall'hard limit mensile impostato sulle chiavi master presso OpenRouter/OpenAI.
- Kill-switch di emergenza: svuotare `PRO_AI_OPENROUTER_API_KEY` disattiva i crediti testuali (gli utenti Pro ricadono su BYOK in modalità `auto`).
- `SPEC.md` è allineato a queste decisioni: requisiti `F-150`–`F-157`, prezzi 7,90 €/59 €/19 €, sconti studenti solo con coupon Paddle. Resta da chiedere a Paddle la tariffa per il Pro Mensile, che sta sotto la soglia dei 10 $.
