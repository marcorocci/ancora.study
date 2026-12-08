# Piano di intervento — Sottotitoli YouTube (retry singolo/batch e fix OAuth) e Player YouTube su iOS Safari PWA

> **Stato:** Approvato da Marco (8 dicembre 2026) dopo revisione critica indipendente (18 rilievi integrati — vedi Sez. 15).
> **Decisione architetturale:** [`docs/adr/0011-retry-sottotitoli-youtube-e-player-pwa.md`](adr/0011-retry-sottotitoli-youtube-e-player-pwa.md) · **Modello:** [`docs/TEMPLATE-PIANO.md`](TEMPLATE-PIANO.md) · **Specifica:** [`docs/SPEC.md`](SPEC.md).

---

## 1. Obiettivo e requisiti

### Cosa costruiamo e per chi
Risolviamo due blocchi reali su mobile (**iPhone/iPad Safari PWA**, con video caricati sul **proprio canale YouTube**):

1. **Affidabilità, diagnostica e retry per i sottotitoli YouTube del proprio canale:**
   - Eliminiamo tutti i bug che impedivano di ottenere i sottotitoli in fase di importazione (taglio silenzioso a `0` sopra i `5` video; scelta non deterministica in `oauth_accounts` se coesistono login Google OIDC e collegamento YouTube; sovrascrittura del refresh token YouTube al login OIDC; salvataggio del finto `channelId = "mine"`; singolo tentativo su 1 sola traccia e solo `?tfmt=vtt` senza ripiego `srt`/nativo `.sbv`; errori silenziati senza codice HTTP né motivo; callback OAuth YouTube che espone JSON grezzo su errore).
   - Introduciamo un endpoint esplicito `POST /api/v1/media/{id}/transcript/youtube` per scaricare/riprovare i sottotitoli ufficiali YouTube di un video del proprio canale in qualsiasi momento — accessibile sia dal lettore del singolo video (`MediaReaderView.tsx`) sia in modalità sequenziale multi-episodio dentro il modale sottotitoli del Progetto (`ProjectBatchSubtitlesModal.tsx`), con errori chiari e azionabili.
2. **Player YouTube su iPhone/iPad Safari PWA («Sign in to confirm you're not a bot»):**
   - Correggiamo le cause tecniche lato nostro (`Referrer-Policy` e `X-Frame-Options` azzerati in NGINX su `location = /index.html`, `Referrer-Policy` mancante in `staging.ancora.study.conf`, `<meta name="referrer">` mancante in `index.html`, bump cache `sw.js` da `v17` a `v18`, `ytScriptPromise` avvelenata dopo timeout/errore, iframe montato imperativamente con `referrerPolicy="strict-origin-when-cross-origin"` **prima** della prima richiesta HTTP + `enablejsapi=1` + `origin` + `widget_referrer=origin` senza leak di UUID + `onError`).
   - Aggiungiamo una via d'uscita immediata per la PWA iOS (dove Safari ITP + isolamento cookie + Private Relay possono comunque far comparire il muro anti-bot di Google senza emettere `onError`): link rapido **«Apri su YouTube»** sincronizzato al minutaggio corrente (`&t=Xs`, usabile in Picture-in-Picture), pulsante **«Ricarica player»**, toggle opzionale **«Modalità alternativa (youtube-nocookie)»** e mini-foglio **«Problemi col video?»** con indicazioni pratiche per iPhone/iPad.
3. **Margine bundle iniziale (`NF-20`) preservando `ProfilePage` offline (`F-143`):**
   - Spostiamo in `React.lazy` in `frontend/src/App.tsx` le **6 pagine esclusivamente online** (`LegalPages`, `VerifyEmailPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `CompleteGooglePage`, `UnsubscribeRemindersPage` — `25,4 KB` raw), mantenendo `ProfilePage` nel bundle iniziale così `/profile` continua a funzionare sempre offline (`F-143`, zero rischi di chunk mancante).

### Requisiti coinvolti (verificati in `docs/SPEC.md`)
- **`F-06`** (`docs/SPEC.md:90`): Accesso con Google OIDC + consenso incrementale YouTube; unificazione account senza perdere lo scope YouTube.
- **`F-35`** (`docs/SPEC.md:124`, `563`): Ricerca in titoli, sottolineature, note e trascrizioni.
- **`F-70`** (`docs/SPEC.md:192`): Aggiunta video YouTube e riproduzione con il player ufficiale incorporato (IFrame Player API).
- **`F-71`** (`docs/SPEC.md:193`): Trascrizione dei video YouTube: video propri con OAuth e API ufficiale (`captions.list`, `captions.download`); altri video con testo incollato o `.srt`/`.vtt`; nessun download di audio/video da YouTube.
- **`F-73`** (`docs/SPEC.md:195`), **`F-76`** (`docs/SPEC.md:198`), **`F-79`** (`docs/SPEC.md:201`): Parsing sottotitoli, trascrizione sincronizzata, capitoli YouTube (senza mai distruggere capitoli AI/manuali esistenti).
- **`F-93`** (`docs/SPEC.md:214` / `DocumentRepository.java:11`): Rispetto dei contenuti oscurati (`hidden_at IS NULL`).
- **`F-110`–`F-112`** (`docs/SPEC.md:160-162`): Progetti di studio multi-sorgente e indicizzazione `document_chunks` per lingua (`NF-34`).
- **`F-143`** (`docs/SPEC.md:242`): Gestione spazio offline dal Profilo funzionante anche offline.
- **`F-180`–`F-184`** (`docs/SPEC.md:291-295`): Import playlist YouTube (sottotitoli OAuth automatici **fino a `5`** nuovi video propri), raggruppamento, modale sottotitoli del Progetto, sicurezza/privacy/bundle/accessibilità.
- **`NF-01`–`NF-07`, `NF-12`, `NF-14`, `NF-20`, `NF-24`, `NF-30`–`NF-34`** (`docs/SPEC.md:316-357`).

### Decisioni prese con Marco (8 dicembre 2026)
1. I video della playlist erano caricati direttamente sul canale YouTube personale di Marco.
2. Conformità rigorosa a `SPEC.md` (`F-71`, `NF-14`): solo API ufficiale YouTube + player ufficiale; nessun servizio esterno di scraping/terze parti.
3. Dispositivo di riferimento per il punto 2: **iPhone/iPad — PWA installata da Safari**.
4. In UI, il pulsante «Scarica sottotitoli YouTube» compare solo quando la trascrizione è assente (per proteggere sottolineature e note già ancorate).

---

## 2. Regole che devono restare sempre vere (invarianti)

1. **Conformità YouTube e zero download media (`F-70`, `F-71`, `NF-14`):** nessun download di flussi audio/video da YouTube e nessuno scraping HTML/timedtext; solo YouTube Data API v3 ufficiale (video propri via OAuth) e IFrame Player API ufficiale.
2. **Isolamento multiutente (`NF-03`) ed email verificata (`F-01`):** `POST /api/v1/media/{id}/transcript/youtube` verifica `requireVerifiedEmail(userId)` (`403 email-not-verified`) e `documentRepository.findByIdAndUserId(documentId, userId)` (`404` per documenti altrui, inesistenti o con `hidden_at IS NOT NULL`), con **`0` chiamate verso Google/YouTube** su ID non posseduti.
3. **Sorgente di verità unica su `oauth_accounts` (`F-06`, `NF-14`):** se un utente collega YouTube e accede anche con Google OIDC (in qualunque ordine), le credenziali vengono unificate su una sola riga senza mai perdere né sovrascrivere `scopes` / `refresh_token_ciphertext` YouTube con un token OIDC; allo scollegamento (`DELETE /api/v1/integrations/youtube`) il token viene revocato presso Google e ripulito da tutte le righe Google dell'utente.
4. **Cap rigoroso su quota YouTube (`F-181`, protezione `10.000` unità/giorno):**
   - In `importYouTubePlaylist`, il limite `youtubePlaylistAutoCaptionsMax` (`5`) conta i **video propri tentati** (`attemptedOwnCaptions < 5`), così una playlist da `6..100` video propri scarica subito i primi `5` (invece di `0`) senza mai superare `5` tentativi, e interrompe subito il loop su `quotaExceeded`, token scaduto o deadline residua `< 8 s`.
   - In `downloadOwnVideoCaptions`, per singolo video si provano al massimo **`2` tracce candidate** e al massimo **`3` chiamate `captions.download` totali** (`<= 600` unità nel caso peggiore): il fallback di formato (`vtt` → `srt` → nativo `.sbv`) scatta **solo** su HTTP `400` (`couldNotConvert`/`invalidFormat`) o errore di parsing, **mai** su `401`/`403`; il passaggio alla 2ª traccia scatta solo su `404` o fallimento completo della 1ª traccia.
5. **Nessun I/O di rete dentro transazione DB e rispetto `F-93`:** `syncYouTubeVideoCaptions`, `addYouTubeVideo` e `importYouTubePlaylist` eseguono tutte le chiamate HTTP (Google/YouTube, S3) **fuori** transazione DB; `syncYouTubeVideoCaptions` persiste dentro una transazione breve con lock `SELECT id FROM documents WHERE id = ? AND user_id = ? AND hidden_at IS NULL FOR UPDATE`.
6. **Preservazione capitoli esistenti (`F-79`):** `syncYouTubeVideoCaptions` salva i capitoli estratti dalla descrizione YouTube **solo se `SELECT COUNT(*) FROM media_chapters WHERE document_id = ? AND user_id = ?` è `0`**, senza mai cancellare capitoli AI (`source='ai'`) o manuali preesistenti.
7. **Mai `401` per token YouTube scaduto (`AuthProvider.tsx:165`):** un refresh token YouTube revocato o scaduto restituisce `422 Unprocessable Entity` (`code: "youtube-reconnect-required"`), mai `401` (che invaliderebbe la sessione Ancora).
8. **Sicurezza log e sanitizzazione (`NF-04`, `NF-12`, `NF-14`):** `LogSanitizer` redige anche i refresh token Google (`1//...`) e i query/form param `refresh_token=` / `client_secret=`; i log registrano solo `documentId`, `videoId`, HTTP status e `errors[0].reason` / `error` JSON, mai body HTTP grezzi, mai token, mai `YOUTUBE_API_KEY` né testo dei sottotitoli; `widget_referrer` verso YouTube invia **solo** `window.location.origin` (mai `window.location.href` con UUID privati).
9. **Header di sicurezza completi su `/index.html` e `referrerpolicy` sul primo caricamento iframe:** `frontend/nginx.conf` e `infra/nginx/local-gateway.conf` emettono sia `Referrer-Policy: strict-origin-when-cross-origin` sia `X-Frame-Options: SAMEORIGIN` anche in `location = /index.html`; `infra/apache/staging.ancora.study.conf` imposta `Referrer-Policy`; `frontend/index.html` dichiara `<meta name="referrer" content="strict-origin-when-cross-origin" />`; `YouTubeEmbeddedPlayer` imposta `referrerPolicy="strict-origin-when-cross-origin"` sull'`<iframe>` **prima** di inserirlo nel DOM.
10. **Budget bundle, offline Profilo e accessibilità (`F-143`, `NF-20`, `NF-30`–`NF-33`):** `ProfilePage` resta disponibile offline; bundle JS iniziale `<= 200,0 KB` gzip; parità 100% chiavi `it.json`/`en.json`; `0` violazioni `axe-core` WCAG 2.1 AA; **ogni** link/pulsante visibile (inclusi i nuovi `<Link to="/profile">` e i pulsanti player) ha target `>= 44×44 px` (`min-h-touch min-w-touch`) su `390 px` e `1280 px` (light e dark).

---

## 3. Dati esistenti e migrazione

- **Schema database:** **nessuna migrazione Flyway necessaria.** Le colonne esistenti coprono tutto (`oauth_accounts` in `V2__accounts_and_sessions.sql:95-109` e `V8__media_transcripts_chapters_and_consent.sql:16-18`; `documents` in `DocumentEntity.java:60-85`).
- **Righe già presenti in produzione/locale:**
  - Documenti YouTube già importati con `transcript_status = 'none'`: diventano subito eleggibili per «Scarica sottotitoli YouTube» (singolo e batch nel Progetto) senza re-importare nulla.
  - Eventuali righe `oauth_accounts` con `youtube_channel_id = 'mine'` (dal bug `YouTubeIntegrationService.java:1122`): l'helper condiviso `ensureResolvedChannelId(oauth, accessToken)` (invocato in `syncYouTubeVideoCaptions`, `addYouTubeVideo` e `importYouTubePlaylist`) rilegge `channels?part=id,snippet&mine=true` e ripara automaticamente la riga DB in una transazione breve non appena trova il vero `UC...`.
  - Eventuali utenti con 2 righe `provider = 'google'` in `oauth_accounts` (una OIDC reale e una `yt-<userId>`): `findBestYouTubeOAuth` seleziona deterministicamente la riga con scope `youtube` + `refresh_token_ciphertext IS NOT NULL`; al successivo ricollegamento YouTube `completeConnectCallback` consolida sulla riga OIDC reale ed elimina il duplicato `yt-*`; allo scollegamento `disconnectYouTube` pulisce tutte le righe Google dell'utente.
- **Dati nel browser / Service Worker:**
  - Bump di `SHELL_CACHE` e `ASSETS_CACHE` da `v17` a `v18` in `frontend/public/sw.js:6-7` per forzare le PWA iOS/Android già installate ad acquisire il nuovo `/index.html` con `<meta name="referrer">`.
- **Rollback:** completamente sicuro e reversibile (nessuna modifica allo schema DB; nuovi campi su `YouTubePlaylistImportResponse` puramente additivi e opzionali).

---

## 4. Codice riusato

| Componente | File e righe verificate | Comportamenti, limiti ed effetti nascosti |
| --- | --- | --- |
| `YouTubeIntegrationService` | `backend/.../media/YouTubeIntegrationService.java:1-1992` | `restClient` ha `connectTimeout=5s`, `readTimeout=10s` (`L164-170`). `addYouTubeVideo` (`L320-388`) è oggi `@Transactional` attorno a I/O HTTP + S3 (spostato su `TransactionTemplate` con I/O fuori transazione + cleanup S3 in `finally`). `videosNeedingCreation.size() <= 5` (`L578`) è il bug del taglio a `0`. `fetchOwnYouTubeChannel` (`L1104-1123`) salva il finto `"mine"` su `items` vuoto. |
| `YouTubeIntegrationController` | `backend/.../media/YouTubeIntegrationController.java:49-67` | `handleCallback` non cattura `ApiProblemException` di `completeConnectCallback`: un errore di stato/sessione mostrava JSON grezzo invece di reindirizzare a `/profile?youtube=error&reason=<code>`. |
| `MediaChapterService` | `backend/.../media/MediaChapterService.java:92-128` | `saveYouTubeChapters` (`L102-106`) esegue `DELETE FROM media_chapters WHERE document_id = ? AND user_id = ?` incondizionatamente. Chiamato in `syncYouTubeVideoCaptions` **solo se il documento ha `0` capitoli**. |
| `MediaTranscriptService` | `backend/.../media/MediaTranscriptService.java:1-503` | `saveParsedSegments` (`L98-173`) fa `DELETE` + `batchUpdate`, aggiorna `language`/`searchConfig`/`extractedText`/`transcriptStatus='ready'`/`transcriptSource` e chiama `documentChunkService.indexMediaTranscriptChunks`. Alla riga `90-92` va incluso `"sbv"` tra i formati `"subtitle_file"`. `requireOwnedMediaDocument` (`L479-496`) garantisce isolamento `user_id` (`404`) + `hidden_at IS NULL` (`DocumentRepository.java:11`). |
| `TranscriptParser` | `backend/.../media/TranscriptParser.java:1-719` | Supporta `vtt`, `srt`, `pasted` e `normalizeCueSegments` idempotente (`L189-218`). Aggiungiamo `.sbv` (`H:MM:SS.mmm,H:MM:SS.mmm` con passaggio in `normalizeCueSegments`) e guardia che rifiuta payload XML/HTML (`<?xml`, `<tt`, `<html`). |
| `OAuthAccountRepository` + `AccountService` + `GoogleOAuthService` | `OAuthAccountRepository.java:1-14`, `AccountService.java:110-154`, `GoogleOAuthService.java:154-360` | `findFirstByUserIdAndProvider` non è deterministico con 2 righe; `saveOAuthLinkRaw` (`L329-349`) crea duplicati rispetto a `yt-<userId>`; `updateRefreshTokenIfPresent` (`L351-359`) non verificava lo scope prima di sovrascrivere un refresh token. |
| `AuthRateLimitFilter` | `backend/.../ratelimit/AuthRateLimitFilter.java:62-94` | `POST /api/v1/media/{id}/transcript/youtube` → `rateLimitService.checkUpload(clientIp)` (`30 req/min`); invariato `POST /api/v1/media/{id}/transcript` (escluso per ADR 0009). |
| `LogSanitizer` | `backend/.../logging/LogSanitizer.java:15-21` | Aggiunta redazione per refresh token Google `1//[A-Za-z0-9._\-]{10,}` e parametri `refresh_token=` / `client_secret=`. |
| `YouTubeEmbeddedPlayer` | `frontend/src/readers/media/YouTubeEmbeddedPlayer.tsx:1-292` | `ytScriptPromise` (`L56-89`) avvelenata dopo timeout/errore; `YT.Player` sostituisce il nodo `<div id={containerId}>` (`L149`); `playerVars.start` (`L156`) usa `initialTimeMs` invece della posizione corrente; overlay `!apiReady` (`L249-288`) senza gestione `onError`. Riscritto con mount imperativo su `<div ref={mountRef} />` e `<iframe>` pre-creato con `referrerPolicy="strict-origin-when-cross-origin"`. |
| `MediaReaderView` + `ReaderPage` | `MediaReaderView.tsx:342-389,812-885,1094-1375`, `ReaderPage.tsx:4666-4716,5574-5597` | `MediaReaderView` ricarica trascrizione+capitoli con `useEffect` mirato solo quando `doc.transcriptStatus === 'ready' && segments.length === 0 && !isOffline`, e dopo `syncYouTubeCaptionsApi` ricarica anche `fetchMediaChaptersApi(doc.id)` aggiornando `onChaptersReady` e `onDurationChange`. |
| `ProjectBatchSubtitlesModal` | `frontend/src/components/projects/ProjectBatchSubtitlesModal.tsx:1-396` | Cleanup su unmount (`cancelRequestedRef`, `AbortController`, `mountedRef`), mutua esclusione `busy = submitting || youtubeSyncing`, snapshot locale delle righe del batch corrente e `onCompleted(savedNow)` anche su arresto parziale. |
| `BottomSheet` | `frontend/src/components/ui/BottomSheet.tsx:1-46` | Aggiunto `max-h-[88dvh] overflow-y-auto` su `Dialog.Content` (`L27`) per schermi mobile bassi. |
| `ProfilePage` + `PlanAndBillingSection` | `ProfilePage.tsx:89-132,425-449,730-772`, `PlanAndBillingSection.tsx:47,55` | `ProfilePage` legge `?youtube=connected|cancelled|error` con `useSearchParams()`, chiama `refreshUser()` una sola volta e rimuove solo `youtube` e `reason` (preservando `?billing=activated`). |
| `nginx.conf`, `local-gateway.conf`, Apache | `frontend/nginx.conf:63-69`, `infra/nginx/local-gateway.conf:84-88`, `infra/apache/app.ancora.study.conf:27`, `infra/apache/staging.ancora.study.conf:21-22` | `app.ancora.study.conf:27` imposta già `Referrer-Policy` in produzione; ripristinati `Referrer-Policy` e `X-Frame-Options` in `location = /index.html` dei due file NGINX e aggiunto `Referrer-Policy` in `staging.ancora.study.conf`. |

---

## 5. Sistemi esterni: stati reali

### A. Google OAuth 2.0 + YouTube Data API v3
- **Quota giornaliera gratuita:** `10.000` unità/giorno per progetto (reset `09:00` IT): `channels.list` (`1`), `videos.list` (`1`), `captions.list` (`50`), `captions.download` (`200`, **anche su 400/404**).
- Costo di `syncYouTubeVideoCaptions`: `251` unità tipiche, **max `651` unità worst-case** (cap `2` tracce / `3` download); `1` sola unità se il video non appartiene al canale collegato (`videos.list` chiamato sempre con `Authorization: Bearer <userAccessToken>` così vede anche i video `private`/`unlisted` del proprio canale).
- **Stati reali `captions.list` / `captions.download`:**
  - `400 Bad Request` (`couldNotConvert` / `invalidFormat`): ripiego `?tfmt=vtt` → `?tfmt=srt` → nativo senza `tfmt` (`.sbv`/`.srt`/`.vtt`, max `2 MB`), rifiutando XML/HTML.
  - `401` / `oauth2/token` `400 invalid_grant` (inclusa scadenza a 7 giorni in Google *Testing mode*): → `422 youtube-reconnect-required` (**mai `401`**).
  - `403` `quotaExceeded` / `dailyLimitExceeded` → `503 youtube-quota-exceeded` (stop immediato di ogni loop).
  - `403` `forbidden` / `insufficientPermissions` → `422 youtube-video-not-owned` (nessun fallback formato/traccia).
  - `404` (`captionNotFound` / `videoNotFound`) o nessuna traccia `serving` → prova eventuale 2ª traccia (entro cap 3 download), altrimenti `422 youtube-captions-not-found`.

### B. YouTube IFrame Player API su iPhone/iPad Safari PWA (`display: standalone`)
- **Script API:** sempre `https://www.youtube.com/iframe_api`.
- **Inizializzazione con `<iframe>` pre-creato (pattern ufficiale «Existing `<iframe>`»):**
  - Montato imperativamente dentro `<div ref={mountRef} />` con `referrerPolicy="strict-origin-when-cross-origin"` impostato **prima** dell'inserimento DOM, `src = https://${host}/embed/${videoId}?enablejsapi=1&playsinline=1&rel=0&iv_load_policy=3&start=${sec}&origin=${origin}&widget_referrer=${origin}`, poi `new window.YT.Player(iframe, { events: { onReady, onStateChange, onError } })`.
  - `ytScriptPromise` azzerata (`null`) con rimozione `<script>` su timeout/onerror.
  - Gestione `onError` (`2`, `5`, `100`, `101`, `150`, `153`) e `apiLoadFailed` con overlay compatto (`<= 219 px`) + «Riprova qui» + «Apri su YouTube».
- **Limite reale iOS Safari PWA:** isolamento cookie ITP + *iCloud Private Relay* / *Nascondi indirizzo IP* possono comunque far mostrare il muro anti-bot di Google senza emettere `onError`, e il flusso OAuth in `SFSafariViewController` ha cookie jar separato. Mitigati con: pulsante diretto **«Apri su YouTube»** (`&t=Xs`), foglio **«Problemi col video?»** (con «Ricarica player», toggle `youtube-nocookie`, guida iOS/Safari/PiP), e redirect pulito `/profile?youtube=error&reason=...` nel callback OAuth.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `POST /api/v1/media/{id}/transcript/youtube` | Tutto l'I/O YouTube fuori transazione DB (`deadline 22 s`, `readTimeout 10 s`); DB intatto e errore `422`/`502`/`503`/`504`. | Idempotente: sostituisce `transcript_segments`, rigenera `document_chunks`, preserva capitoli esistenti (`COUNT(*) == 0`). | Se eliminato/oscurato nel frattempo, `FOR UPDATE AND hidden_at IS NULL` risponde `404`. | Lock `FOR UPDATE` serializza le scritture sullo stesso documento; zero duplicati. |
| `addYouTubeVideo` / `importYouTubePlaylist` (`> 5` video propri) | I/O HTTP + S3 fuori transazione con cleanup S3 in `finally`. Playlist tenta max `5` video propri (contando i tentati) entro `45 s` (stop sotto `8 s` residui); stop immediato su `quotaExceeded`/`invalid_grant`. | `pg_advisory_xact_lock` per utente; video esistenti riusati; contatori `captionsImportedCount` e `captionsPendingOwnCount` calcolati sotto lock. | `PreparedNewVideo` indicizzato per `videoId`. | `pg_advisory_xact_lock` + cleanup S3 in `finally`; zero duplicati né file orfani. |
| Batch «Scarica da YouTube» (`ProjectBatchSubtitlesModal`) | Sequenziale `1` alla volta (max `15`/passata) su snapshot locale; prosegue su errore singolo; stop immediato su `503`/`422 reconnect`/`429`; chiama `onCompleted(savedNow)` se `savedNow > 0`. | Ritenta solo i video ancora con `transcriptStatus !== 'ready'`. | Chiusura/unmount esegue `cancelRequestedRef = true`, `AbortController.abort()`, `mountedRef = false`. | Mutua esclusione `busy = submitting || youtubeSyncing` su tutti i controlli (incluso close `X`). |
| Unificazione `oauth_accounts` + callback OAuth | `@Transactional`; errori in `handleCallback` → `302 /profile?youtube=error&reason=<code>`. | Ricollegare YouTube consolida sulla riga OIDC reale ed elimina duplicati `yt-*`. | Email→YouTube→Google Login e Google Login→YouTube convergono su 1 riga senza mai sovrascrivere un token YouTube con uno OIDC. | `UNIQUE (provider, subject)` + `findBestYouTubeOAuth`. |
| `YouTubeEmbeddedPlayer` | Timeout/onerror resetta `ytScriptPromise = null`, rimuove `<script>`, mostra overlay con «Riprova qui» e «Apri su YouTube». | Reload / toggle `youtube-nocookie` distrugge `YT.Player`, svuota `mountRef` e riparte da `latestTimeMsRef.current`. | Guard `mounted` + generazione impedisce callback stantie. | Un solo `<iframe>`/`YT.Player` per volta dentro `mountRef`. |

---

## 7. Tempo e versioni

- Lock `SELECT id FROM documents WHERE id = ? AND user_id = ? AND hidden_at IS NULL FOR UPDATE` in `syncYouTubeVideoCaptions`.
- Bump `SHELL_CACHE` / `ASSETS_CACHE` da `v17` a `v18` in `frontend/public/sw.js`.
- Timeout allineati: backend `connectTimeout = 5 s`, `readTimeout = 10 s`, deadline `22 s` (worst-case `<= 32 s`) vs client `timeoutMs: 35_000`.
- Scadenza token Google (`invalid_grant` / 7 giorni in *Testing mode*) → `422 youtube-reconnect-required` con pulsante/link `>= 44 px` verso `/profile`.

---

## 8. Limiti del dispositivo e budget misurati

- Body `captions.download` limitato a `2_000_000` byte (`2 MB`) prima del parsing; zero file media in RAM; batch client `1` video alla volta.
- **Misura reale bundle iniziale prima della modifica (`pnpm --dir frontend run check:bundle`):**
  - `assets/index-*.js`: `613.3 KB` raw / `180.8 KB` gzip · `assets/vendor-*.js`: `51.2 KB` raw / `18.0 KB` gzip → **Totale: `198.8 KB` gzip** (limite `200.0 KB`).
- **Strategia `NF-20` + `F-143`:** `ProfilePage` resta nel bundle iniziale (offline garantito anche con `0` libri scaricati); spostate in `React.lazy` le **6 pagine online-only** (`LegalPages`, `VerifyEmailPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `CompleteGooglePage`, `UnsubscribeRemindersPage`, `25,4 KB` raw → risparmio `~5–6 KB` gzip; totale stimato `~193–194 KB` gzip).

---

## 9. Risorse condivise e interazioni tra funzioni

- Quota YouTube (`10.000` unità/giorno): cap `5` video propri tentati in import playlist; max `651` unità per retry singolo (`1` unità se video altrui); batch Progetto limitato a `15` video/passata con stop su `503`/`422`/`429`.
- Rate limit `checkUpload` (`30 req/min` per IP) su `POST /api/v1/media/{id}/transcript/youtube` (due passate batch da 15 entro 60 s possono toccare `429`, gestito con arresto pulito e salvataggio parziale).
- Interazione con Ricerca/Studio/Tutor: `saveParsedSegments` rigenera `document_chunks` e `MediaReaderView` ricarica capitoli + aggiorna badge Progetto.

---

## 10. Punti di ingresso dell'utente

1. **Profilo (`/profile`):** descrizione chiara sotto «Canale YouTube», nota breve iOS PWA, banner su `?youtube=connected|cancelled|error&reason=...` con rimozione selettiva via `useSearchParams` (preservando `?billing=activated`).
2. **Importazione playlist (`LibraryPage` / `ProjectSourcesModal` / Share Target):** fino a `5` video propri tentati anche su playlist da `6..100` episodi; `captionsImportedCount` e `captionsPendingOwnCount` opzionali in risposta.
3. **Lettore (`/read/:id` e `/projects/:projectId`) senza trascrizione:** pulsante «Scarica sottotitoli YouTube» se `youtubeLinked && !isOffline`, oppure CTA `min-h-touch min-w-touch` verso `/profile`.
4. **Modale sottotitoli del Progetto (`ProjectBatchSubtitlesModal`):** sezione in cima «Scarica dal tuo canale YouTube» (sequenziale max `15`/passata) + sezione `.srt`/`.vtt` invariata.
5. **Player YouTube nel lettore:** «Apri su YouTube» (`&t=Xs`, `min-h-touch`), «Problemi col video?» (`BottomSheet` scorrevole con «Apri su YouTube», «Ricarica player», toggle `youtube-nocookie`, guida iOS Safari) e overlay compatto su `onError`/`apiLoadFailed`.

---

## 11. Processi e configurazione

- `backend-api`: `OAuthAccountRepository`, `GoogleOAuthService`, `AccountService`, `LogSanitizer`, `TranscriptParser`, `MediaTranscriptService`, `YouTubeIntegrationService`, `YouTubeIntegrationController`, `MediaController`, `MediaDtos`, `AuthRateLimitFilter`.
- `backend-worker` e `landing`: nessuna modifica.
- `frontend` + `infra/`: `App.tsx`, `index.html`, `public/sw.js`, `nginx.conf`, `infra/nginx/local-gateway.conf`, `infra/apache/staging.ancora.study.conf`, `BottomSheet.tsx`, `YouTubeEmbeddedPlayer.tsx`, `MediaReaderView.tsx`, `ProjectBatchSubtitlesModal.tsx`, `ProfilePage.tsx`, `mediaApi.ts`, `youtubePlaylistApi.ts`, `it.json`, `en.json`.
- Documentazione aggiornata nello stesso commit: `docs/youtube-sottotitoli-pwa.md`, `docs/adr/0011-retry-sottotitoli-youtube-e-player-pwa.md`, `docs/SPEC.md`, `docs/MANUALE-VPS.md`.

---

## 12. Sicurezza e privacy

- `LogSanitizer` redige `1//...`, `refresh_token=`, `client_secret=`; nessun body HTTP grezzo nei log; test `CapturedOutput` verificato.
- `widget_referrer` invia solo `window.location.origin` (zero leak UUID).
- Link «Apri su YouTube» costruito solo da `youtubeVideoId` validato con `rel="noopener noreferrer"`.

---

## 13. Verifica

- Unit test backend (`.sbv`, rifiuto XML/HTML, `rankCaptionCandidates`, `LogSanitizer`).
- Integration test backend (`MediaPipelineAndYouTubeIntegrationTest`, `YouTubePlaylistIntegrationTest`): retry singolo su video proprio (anche `private`), fallback `400 -> srt -> sbv`, fallback 2ª traccia `404` (`<= 3` chiamate), protezione capitoli AI, riparazione `"mine"`, unificazione `oauth_accounts` + `updateRefreshTokenIfPresent`, callback redirect su errore, playlist `7` video (`5` tentati), `403 email-not-verified`, isolamento `404` + `hidden_at`, `CapturedOutput` pulito, concorrenza parallela, rate limit `checkUpload`.
- Vitest (`MediaReaderFlows.test.tsx`, `Fase18YouTubePlaylistFlows.test.tsx`, `ProfilePage`, `NF_32_translations.test.tsx`).
- Playwright E2E (`390 px` + `1280 px`, light + dark, `axe-core` WCAG 2.1 AA, touch targets `>= 44 px`, stub `youtube.com` e `youtube-nocookie.com`).
- Tutti i controlli `CLAUDE.md` (Maven + JaCoCo `>= 80%`, typecheck, Vitest `>= 70%`, build + `check:bundle <= 200.0 KB`, Playwright E2E, `docker compose config -q`, `git diff --check`).

---

## 14. Domande aperte

Tutte chiuse con Marco l'8 dicembre 2026: il pulsante «Scarica sottotitoli YouTube» compare solo quando la trascrizione è assente.

---

## 15. Revisione critica

Revisione indipendente eseguita da un agente separato (`research`) sul codice reale, test, configurazioni NGINX/Apache e `docs/SPEC.md`. Tutti i **18 rilievi** trovati sono stati recepiti prima dell'esecuzione:

- **Critici (4/4):** (1) `ProfilePage` mantenuta nel bundle iniziale per `F-143` offline, spostando in lazy solo le 6 pagine online-only; (2) cap quota YouTube a `2` tracce / `3` download max (`<= 600` unità), body `<= 2 MB`, timeout allineati (`22 s` + `10 s` vs `35 s` client) e cap `5` playlist sui video propri tentati; (3) `MediaChapterService.saveYouTubeChapters` invocato solo con `0` capitoli esistenti per preservare i capitoli AI; (4) `min-h-touch min-w-touch` (`>= 44×44 px`) obbligatorio su tutti i nuovi `<Link to="/profile">` e pulsanti per `assertTouchTargetsAndAxe`.
- **Alti (4/4):** (5) `<iframe>` pre-creato imperativamente con `referrerPolicy` prima del mount DOM, reset `ytScriptPromise`, `widget_referrer=origin`, `latestTimeMsRef`, overlay errori compatto; (6) riparazione `"mine"`, nuovo downloader e I/O fuori transazione estesi a `addYouTubeVideo`/`importYouTubePlaylist` + protezione `updateRefreshTokenIfPresent` e consolidamento duplicati `yt-*`; (7) `AND hidden_at IS NULL` nel lock `FOR UPDATE` (`F-93`) e Bearer OAuth su `videos.list`; (8) redirect pulito `/profile?youtube=error&reason=<code>` in `YouTubeIntegrationController.handleCallback` + nota cookie jar iOS PWA.
- **Medi (7/7):** (9) `useEffect` mirato senza doppia fetch + `fetchMediaChaptersApi` in `MediaReaderView`; (10) cleanup unmount, `busy` condiviso, snapshot righe e `onCompleted` parziale in `ProjectBatchSubtitlesModal`; (11) `captionsImportedCount`/`captionsPendingOwnCount` calcolati sotto lock e opzionali sul DTO TS; (12) `.sbv` come `"subtitle_file"` e rifiuto XML/HTML in `TranscriptParser`; (13) `LogSanitizer` su `1//...`, `refresh_token=`, `client_secret=`; (14) `BottomSheet` con `max-h-[88dvh] overflow-y-auto`; (15) `X-Frame-Options` su `location = /index.html` nei due NGINX + `Referrer-Policy` su `staging.ancora.study.conf`.
- **Bassi (3/3):** (16) test `403 email-not-verified` + inserimento in `mediaEndpointsForIsolation()`; (17) stub Playwright `**/*youtube-nocookie.com/**` + pulizia selettiva `useSearchParams` in `ProfilePage`; (18) link `SPEC.md` corretti (`124`, `316-357`) e gestione `429` su passate batch consecutive.
