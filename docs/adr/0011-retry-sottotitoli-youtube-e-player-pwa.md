# ADR 0011 — Retry sottotitoli YouTube (singolo/batch), robustezza OAuth e player iOS Safari PWA

- **Stato:** Approvato (8 dicembre 2026)
- **Piano di riferimento:** [`docs/youtube-sottotitoli-pwa.md`](../youtube-sottotitoli-pwa.md)
- **Requisiti correlati:** `F-01`, `F-06`, `F-35`, `F-70`, `F-71`, `F-73`, `F-76`, `F-79`, `F-93`, `F-110`–`F-112`, `F-143`, `F-180`–`F-184`, `NF-01`–`NF-07`, `NF-12`, `NF-14`, `NF-20`, `NF-24`, `NF-30`–`NF-34`

## Contesto

Nell'uso reale su mobile (**iPhone/iPad Safari PWA**) con playlist di video caricati sul proprio canale YouTube sono emersi due blocchi operativi:

1. **Sottotitoli YouTube non scaricati e nessun retry:** l'import playlist spegneva del tutto il download OAuth (`0` su `N`) appena i nuovi video superavano `5` (`videosNeedingCreation.size() <= 5`), salvava il finto ID `"mine"` se `channels?mine=true` tornava vuoto, non gestiva in modo deterministico eventuali righe duplicate in `oauth_accounts` tra Google OIDC e YouTube OAuth, provava una sola traccia nel solo formato `?tfmt=vtt` silenziando gli errori HTTP, e non offriva alcun endpoint o pulsante per riprovare su video già importati. Inoltre il callback OAuth YouTube esponeva JSON grezzo in caso di errore di stato/sessione (frequente su PWA iOS per isolamento cookie di `SFSafariViewController`).
2. **Blocco anti-bot YouTube nel player incorporato su iOS Safari PWA:** i file NGINX (`frontend/nginx.conf` e `infra/nginx/local-gateway.conf`) azzeravano `Referrer-Policy` e `X-Frame-Options` su `location = /index.html` (e `staging.ancora.study.conf` mancava di `Referrer-Policy`); `index.html` mancava di `<meta name="referrer">`; `YouTubeEmbeddedPlayer` non passava `origin`/`widget_referrer`/`referrerpolicy` prima del mount dell'iframe, avvelenava `ytScriptPromise` dopo un fallimento, non gestiva `onError` né offriva vie d'uscita (link diretto a YouTube al minutaggio corrente, ricarica player, toggle `youtube-nocookie`, guida Safari/iOS).

## Decisioni

1. **Endpoint esplicito di retry `POST /api/v1/media/{id}/transcript/youtube` + diagnostica strutturata (`F-71`, `F-181`, `NF-03`, `NF-14`):**
   - Tutto l'I/O verso Google/YouTube avviene fuori transazione DB (`connectTimeout = 5 s`, `readTimeout = 10 s`, deadline `22 s`, client `35 s`), con verifica `requireVerifiedEmail`, isolamento `user_id` (`404` anche su `hidden_at IS NOT NULL`, `F-93`) e rate limit `checkUpload` (`30 req/min`).
   - La lettura metadati video (`videos.list`) usa sempre `Authorization: Bearer <userAccessToken>` (supportando anche video `private`/`unlisted` del proprio canale) e blocca subito i video di altri canali con `422 youtube-video-not-owned` (`1` unità invece di `251`).
   - Il downloader prova al massimo `2` tracce candidate (`standard > asr > forced`, lingua preferita) e al massimo `3` chiamate `captions.download` totali (`<= 600` unità worst-case), limitando il body a `2 MB`, ripiegando `?tfmt=vtt` → `?tfmt=srt` → nativo `.sbv` **solo** su HTTP `400` / errore parsing (mai su `401`/`403`) e rifiutando payload XML/HTML non supportati in `TranscriptParser`.
   - I token scaduti/revocati (`invalid_grant`, inclusa la scadenza a 7 giorni in Google *Testing mode*) rispondono `422 youtube-reconnect-required` (**mai `401`** per non disconnettere la sessione Ancora).
   - La persistenza usa lock `SELECT id FROM documents WHERE id = ? AND user_id = ? AND hidden_at IS NULL FOR UPDATE`, rigenera `transcript_segments` e `document_chunks`, e scrive i capitoli da descrizione YouTube **solo se `media_chapters` ha `0` righe** (preservando capitoli AI/manuali, `F-79`).
   - In `importYouTubePlaylist`, il tetto `youtubePlaylistAutoCaptionsMax` (`5`) conta i video propri **tentati**, scaricando quindi i primi `5` anche su playlist da `6..100` video, ed espone `captionsImportedCount` e `captionsPendingOwnCount` calcolati sotto lock.
   - In UI: pulsante **«Scarica sottotitoli YouTube»** nell'empty state di `MediaReaderView` (solo quando la trascrizione è assente, per proteggere sottolineature/note esistenti) e sezione sequenziale **«Scarica dal tuo canale YouTube»** (max `15` video/passata, snapshot locale, mutua esclusione e stop su `503`/`422`/`429`) in `ProjectBatchSubtitlesModal`.

2. **Consolidamento `oauth_accounts`, sanitizzazione log e callback OAuth resiliente (`F-06`, `NF-12`, `NF-14`):**
   - `OAuthAccountRepository.findAllByUserIdAndProvider` + selettore deterministico `findBestYouTubeOAuth` preferiscono sempre la riga con scope `youtube` e `refresh_token_ciphertext != null`.
   - `GoogleOAuthService` unifica eventuali righe `yt-<userId>` su login Google e non sovrascrive mai un refresh token YouTube con uno OIDC privo di scope `youtube`.
   - `ensureResolvedChannelId` ripara automaticamente eventuali righe storiche con `youtube_channel_id = 'mine'` in tutti i flussi YouTube.
   - `YouTubeIntegrationController.handleCallback` intercetta `ApiProblemException` reindirizzando a `/profile?youtube=error&reason=<code>`, e `ProfilePage` legge/pulisce selettivamente solo `youtube` e `reason` tramite `useSearchParams`.
   - `LogSanitizer` esteso ai refresh token Google (`1//...`) e ai parametri `refresh_token=` / `client_secret=`.

3. **Player YouTube compatibile con iOS Safari PWA (`F-70`, `NF-30`, `NF-31`):**
   - Ripristinati `Referrer-Policy: strict-origin-when-cross-origin` e `X-Frame-Options: SAMEORIGIN` in `location = /index.html` di `frontend/nginx.conf` e `infra/nginx/local-gateway.conf`; aggiunto `Referrer-Policy` in `infra/apache/staging.ancora.study.conf`, `<meta name="referrer">` in `frontend/index.html` e bump cache Service Worker `v17` → `v18` (`frontend/public/sw.js`).
   - `YouTubeEmbeddedPlayer` monta imperativamente l'`<iframe>` dentro `<div ref={mountRef} />` con `referrerPolicy="strict-origin-when-cross-origin"` **prima** dell'inserimento DOM, `enablejsapi=1`, `origin=window.location.origin`, `widget_referrer=window.location.origin` (zero UUID privati), reset di `ytScriptPromise` su errore/timeout, `latestTimeMsRef` per riprendere al secondo corrente su reload/switch host, e overlay compatto su `onError` / `apiLoadFailed`.
   - In `MediaReaderView`: pulsante diretto **«Apri su YouTube»** (`&t=Xs`) e pulsante **«Problemi col video?»** (`BottomSheet` scorrevole con `max-h-[88dvh] overflow-y-auto`, «Apri su YouTube» con nota Picture-in-Picture, «Ricarica player», toggle `youtube-nocookie` e guida iOS Safari/Private Relay).

4. **Budget bundle iniziale `NF-20` senza rompere `ProfilePage` offline (`F-143`):**
   - `ProfilePage` resta nel bundle iniziale per garantire l'accesso offline a `/profile` anche con `0` libri scaricati; spostate in `React.lazy` in `App.tsx` le sole `6` pagine puramente online (`LegalPages`, `VerifyEmailPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `CompleteGooglePage`, `UnsubscribeRemindersPage`), riportando il bundle iniziale ben sotto i `200,0 KB` gzip.

## Conseguenze

- **Positive:** anche playlist lunghe del proprio canale scaricano subito i primi `5` sottotitoli e i restanti sono recuperabili con 1 tocco (singolo o batch) con diagnostica reale; su iPhone/iPad PWA il player ha i parametri/header corretti e una via d'uscita immediata verso YouTube/PiP o `youtube-nocookie`.
- **Limiti noti accettati:** Google continua a non consentire `captions.download` su video di terzi (`F-71`), e Safari iOS in modalità `standalone` può comunque far comparire il muro anti-bot di YouTube o isolare i cookie OAuth in `SFSafariViewController` — entrambi i casi sono ora spiegati onestamente con azioni dirette in UI e nel manuale VPS.
