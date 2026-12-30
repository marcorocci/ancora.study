# Checklist SEO & Webmaster della Landing — Ancora (`ancora.study`)

Questo documento raccoglie le regole verificate su **Google Search Console** e **Bing Webmaster Tools** per tutte le pagine statiche generate da [`landing/scripts/generate-html.mjs`](../landing/scripts/generate-html.mjs). Ogni agente AI che aggiunge o modifica pagine della landing deve rispettarle **prima** del build.

---

## 1. Soglie obbligatorie su `<title>`, `<meta description>` e `<h1>`

Bing Webmaster Tools (Site Scan / URL Inspection) e Google Search segnalano errori o troncano gli snippet quando i metadati escono da questi intervalli:

| Elemento | Soglia Bing / Google | Vincolo imposto dal build (`generate-html.mjs`) | Regola pratica |
| :--- | :--- | :--- | :--- |
| `<title>` | Troppo lungo oltre `~65–70` car. (Google tronca a `~58–60` car. / `~580 px`); troppo corto sotto `~25–30` car. | **`30 – 60` caratteri** | Metti la keyword principale all’inizio e chiudi con ` — Ancora Study` (`15` car.) per dissociare chiaramente il brand. Evita elenchi infiniti di keyword. |
| `<meta name="description">` | Troppo lunga oltre `~155–160` car.; troppo corta sotto `~70–100` car. | **`110 – 155` caratteri** | Una frase o due frasi complete con beneficio chiaro e parole chiave naturali; evita emoji superflue nei meta tag. |
| `<h1>` | Esattamente **1 solo `<h1>`** per pagina, descrittivo e coerente col `<title>` | **`h1Count === 1`** (verificato in E2E) | Mai saltare livelli di heading; niente `<h1>` duplicati nella stessa pagina. |

### Guardia automatica (anti-regressione)

Le soglie sopra sono applicate automaticamente in due punti — non vanno mai abbassate né aggirate:
1. **In fase di build:** `assertSeoMetaBounds()` in [`landing/scripts/generate-html.mjs`](../landing/scripts/generate-html.mjs) interrompe `pnpm --dir landing run build` e `typecheck` se anche una sola delle 26 pagine (Home IT/EN, 4 pagine tool gratuiti IT/EN, 12 guide verticali IT/EN, 8 pagine legali IT/EN) ha `<title>` fuori `30–60` caratteri o `<meta description>` fuori `110–155` caratteri.
2. **In fase di E2E:** `assertSeoMetaLengths()` in [`landing/e2e/landing.spec.ts`](../landing/e2e/landing.spec.ts) verifica su browser reale (`390 px` e `1280 px`) la lunghezza di `document.title`, di `meta[name="description"]` e `h1Count === 1`.

---

## 2. Struttura HTML, URL canonici, `hreflang` e dati strutturati

1. **URL puliti senza `.html` e senza trailing slash** (eccetto `/` e `/en/`):
   - Ogni pagina (Home, guide verticali e pagine legali `/privacy`, `/cookie-policy`, `/terms`, `/refund` IT/EN) ha `<link rel="canonical">` verso il proprio URL pulito (`https://ancora.study/...`).
   - [`landing/nginx.conf`](../landing/nginx.conf) reindirizza `301` da `/index.html`, `/en/index.html` e dalle varianti `.html` / `/` sia delle pagine legali sia delle guide verso l’URL canonico, usando sempre `$request_uri` per evitare loop interni con `try_files`.
2. **Parità bilingue IT / EN (`NF-32`) e `hreflang` bidirezionale:**
   - Ogni pagina ha sempre `<link rel="alternate" hreflang="it">`, `hreflang="en"` e `hreflang="x-default"` (che punta alla versione inglese `/en/...` come fallback internazionale) coerenti tra HTML e `sitemap.xml`.
3. **Markup strutturato (JSON-LD + Open Graph):**
   - In Bing URL Inspection la voce **«2 Markup types found»** è un segnale positivo: indica che Bing ha riconosciuto entrambi i formati presenti (**JSON-LD** e **Open Graph**).
   - **Home IT/EN:** `Organization` (con `founder` e `sameAs` verso GitHub e YouTube), `WebSite`, `SoftwareApplication`, `FAQPage`.
   - **Strumenti gratuiti interattivi IT/EN (Calcolatore Piano Esame, Convertitore Markdown/CSV → Anki `.apkg`):** `WebApplication` (`isAccessibleForFree: true`, `price: "0"`), `BreadcrumbList`, `FAQPage`, `og:type="website"` e visual dedicati `1200×630` PNG (`landing/public/guides/exam-calculator-{it,en}.png`, `anki-converter-{it,en}.png`).
   - **Guide verticali IT/EN:** `Article` (con `datePublished`, `dateModified`, `author`, `publisher`, `image`), `SoftwareApplication`, `BreadcrumbList`, `FAQPage`, `og:type="article"`, `article:published_time`, `article:modified_time` e immagine dedicata `1200×630` PNG (`landing/public/guides/*.png`).
4. **Immagini e banner cookie:**
   - Ogni guida verticale ha almeno un visual dedicato `1200×630` con `width`, `height` e `alt` descrittivo (zero immagini senza `alt`).
   - `#cookie-banner` e `#cookie-toast` mantengono sempre l’attributo `data-nosnippet` così il testo legale del banner non entra negli snippet di Google e Bing.
5. **Sitemap focalizzata (`landing/public/sitemap.xml`):**
   - Include **solo** le pagine editoriali e utility canoniche (Home IT/EN + tool gratuiti IT/EN + guide verticali IT/EN — attualmente `18` URL) con `<lastmod>` reale (`YYYY-MM-DD`) e `xhtml:link` `hreflang`.
   - Le pagine legali (`/privacy`, `/cookie-policy`, `/terms`, `/refund` IT/EN) restano raggiungibili dal footer ma **non** entrano nella sitemap per non diluire il crawl budget. Anche `/llms.txt` resta fuori da `sitemap.xml`. Non aggiungere tag deprecati (`<changefreq>`, `<priority>`).
6. **File `llms.txt` per crawler AI (`https://ancora.study/llms.txt`):**
   - Generato automaticamente in `landing/public/llms.txt` da [`landing/scripts/generate-html.mjs`](../landing/scripts/generate-html.mjs) (a partire da `LANDING_COPY`, `GUIDES_COPY` e `TOOLS_COPY`) secondo lo standard `llmstxt.org`, con fatti verificabili, prezzi trasparenti e tutti i link canonici EN + IT.
   - Servito da Nginx con `charset utf-8;` (`landing/nginx.conf`) e `Cache-Control: no-cache`, così simboli come `€`, `—` e lettere accentate risultano sempre leggibili senza mojibake.

---

## 3. Igiene di indicizzazione di `app.ancora.study`

L’applicazione privata (`app.ancora.study`) **non** deve comparire nei risultati di ricerca, ma deve restare leggibile dai crawler affinché leggano il `noindex`:
- [`frontend/public/robots.txt`](../frontend/public/robots.txt): `Allow: /`, `Disallow: /api/`, `Disallow: /actuator/` (mai `Disallow: /`, altrimenti Google segnala *«Indicizzata ma bloccata da robots.txt»*).
- [`frontend/index.html`](../frontend/index.html): `<meta name="robots" content="noindex, nofollow" />`.
- [`frontend/nginx.conf`](../frontend/nginx.conf): `add_header X-Robots-Tag "noindex, nofollow" always;` e `location = /robots.txt` servito come `text/plain` senza fallback SPA HTML.

---

## 4. IndexNow (già attivo su `ancora.study`)

**Cos’è:** IndexNow è il protocollo aperto (promosso da Microsoft Bing e Yandex, usato anche per l’indice di DuckDuckGo, ChatGPT Search, Perplexity, Seznam e Naver) che permette a un sito di **notificare istantaneamente** i motori di ricerca quando una pagina viene creata o aggiornata, senza aspettare giorni per la scansione automatica. *(Nota: Google non partecipa a IndexNow e continua a basarsi su `sitemap.xml`, link interni e backlink esterni.)*

**Configurazione già presente nel repository:**
- File chiave pubblico verificato dal crawler: [`landing/public/8f3c2a91e4b7d605a2c8f19e3b74d5a0.txt`](../landing/public/8f3c2a91e4b7d605a2c8f19e3b74d5a0.txt) → servito live su `https://ancora.study/8f3c2a91e4b7d605a2c8f19e3b74d5a0.txt` (`200 OK`, `text/plain`, `32` byte).
- Script di notifica automatica: [`landing/scripts/ping-indexnow.mjs`](../landing/scripts/ping-indexnow.mjs) (legge tutti gli URL da `landing/public/sitemap.xml` e invia un unico POST JSON ad `https://api.indexnow.org/indexnow`).

**Quando eseguirlo:** dopo **ogni** deploy in produzione della landing che aggiunge o modifica testi, titoli, meta description o nuove guide:

- **Dal PC di sviluppo (consigliato):**
  ```bash
  node landing/scripts/ping-indexnow.mjs
  ```
  Esito atteso: `HTTP 200` o `HTTP 202` (*Accepted*).
- **Dalla VPS (dove Node/pnpm non sono installati sull’host):**
  ```bash
  curl -i -X POST "https://api.indexnow.org/indexnow" \
    -H "Content-Type: application/json; charset=utf-8" \
    -d '{"host":"ancora.study","key":"8f3c2a91e4b7d605a2c8f19e3b74d5a0","keyLocation":"https://ancora.study/8f3c2a91e4b7d605a2c8f19e3b74d5a0.txt","urlList":["https://ancora.study/","https://ancora.study/en/","https://ancora.study/calcolatore-piano-esame","https://ancora.study/en/exam-study-plan-calculator","https://ancora.study/convertitore-anki-apkg","https://ancora.study/en/markdown-csv-to-anki-apkg","https://ancora.study/alternativa-notebooklm","https://ancora.study/en/notebooklm-alternative","https://ancora.study/studiare-pdf-universitari","https://ancora.study/en/study-pdf-textbooks","https://ancora.study/flashcard-fsrs-da-pdf","https://ancora.study/en/pdf-to-fsrs-flashcards","https://ancora.study/metodo-feynman-e-modalita-esame","https://ancora.study/en/feynman-technique-exam-mode","https://ancora.study/ocr-pdf-scansionati-e-anki","https://ancora.study/en/ocr-scanned-pdf-anki-offline","https://ancora.study/studiare-playlist-youtube","https://ancora.study/en/study-youtube-playlists"]}'
  ```
- **Regola di sicurezza:** non cambiare o rinominare la chiave `8f3c2a91e4b7d605a2c8f19e3b74d5a0` senza aggiornare insieme file `.txt`, script `ping-indexnow.mjs` e test E2E.

---

## 5. Checklist rapida prima di aggiungere una nuova guida

1. Crea entrambe le versioni **IT + EN** in [`landing/src/i18n/guidesCopy.mjs`](../landing/src/i18n/guidesCopy.mjs) con `metaTitle` (`30–60` car.), `metaDescription` (`110–155` car.), `datePublished` e `dateModified` reali.
2. Genera i due visual PNG `1200×630` (`-it.png` e `-en.png`) in `landing/public/guides/` con `alt` descrittivo.
3. Aggiungi i redirect `301` per le varianti `.html` e trailing slash in [`landing/nginx.conf`](../landing/nginx.conf).
4. Aggiungi la coppia IT/EN in [`landing/e2e/landing.spec.ts`](../landing/e2e/landing.spec.ts) e aggiorna il conteggio `<loc>` atteso di `sitemap.xml`.
5. Esegui tutti i controlli:
   ```bash
   pnpm --dir landing run typecheck
   pnpm --dir landing run test:unit
   pnpm --dir landing run build
   pnpm --dir landing run check:bundle
   pnpm --dir landing run test:e2e
   ```
6. Dopo il deploy sulla VPS, lancia `node landing/scripts/ping-indexnow.mjs` e verifica `HTTP 200/202`.
