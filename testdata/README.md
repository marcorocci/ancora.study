# Cartella `testdata/` — File di prova liberi da diritti

Questa cartella raccoglie i campioni di prova (tutti di pubblico dominio / CC0 o generati internamente per Ancora) usati dai test automatici della pipeline documenti e media (`F-10`–`F-15`, `F-70`–`F-80`, `NF-08`, `NF-23`, `NF-27`, `NF-34`).
Nessun file protetto da diritto d'autore di terzi è né deve essere incluso nel repository.

## Contenuto

- `documents/saggio-italiano.txt` — Testo in italiano con forme flesse (`studio`, `studiato`) per verificare lo stemming PostgreSQL `italian` (`NF-34`).
- `documents/english-study-notes.md` — Appunti Markdown in inglese con titoli `#` / `##` per verificare la conversione in EPUB e lo stemming `english` (`F-11`, `NF-34`).
- `documents/dispensa-chimica.html` — Pagina HTML5 con metadati `<title>`, `<meta name="author">` e `lang="it"`.
- `documents/racconto-pubblico-dominio.fb2` — Ebook FictionBook 2.0 XML valido con titolo, autore e lingua.
- `documents/appunti-storia.rtf` — Documento Rich Text Format (`.rtf`) valido.
- `media/lezione-campione.mp4` — Breve video MP4 H.264 + AAC da 10 s generato sinteticamente con `ffmpeg` (`lavfi` + `sine`), con `faststart` (`F-72`, `F-80`, `NF-27`).
- `media/audio-campione.ogg` — Breve traccia audio Opus da 10 s generata sinteticamente con `ffmpeg` (`F-72`, `F-77`, `NF-27`).
- `media/sottotitoli-lezione.srt` — Sottotitoli SubRip (`.srt`) di esempio con 3 segmenti sincronizzati (`F-71`, `F-73`).
- `media/sottotitoli-lezione.vtt` — Sottotitoli WebVTT (`.vtt`) di esempio con tag voce e metadati (`F-71`, `F-73`).
- `media/trascrizione-youtube-incollata.txt` — Esempio di trascrizione YouTube copiata dal pannello «Mostra trascrizione» con minutaggi (`F-71`).
- `hostile/malformed.pdf` — Intestazione `%PDF-1.7` con struttura interna corrotta (`NF-08`).
- `hostile/fake-extension.pdf` — Intestazione eseguibile Windows PE (`MZ`) rinominata `.pdf` (`F-11`, `NF-08`).

I campioni binari compatti (`PDF`, `PDF scansionato`, `EPUB`, `EPUB con <script>`, `EPUB con DRM`, `MOBI` / `AZW3` con e senza DRM, `DOCX con tabelle`, `ODT`, `CBZ`, `archivio zip-bomb` e `PDF protetto da password`) sono costruiti deterministicamente da `TestDocumentFixtures.java` nei test di integrazione per mantenere il repository snello e riproducibile.
