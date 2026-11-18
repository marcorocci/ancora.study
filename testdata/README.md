# Cartella `testdata/` — File di prova liberi da diritti

Questa cartella raccoglie i campioni di prova (tutti di pubblico dominio / CC0 o generati internamente per Ancora) usati dai test automatici della pipeline documenti (`F-10`–`F-15`, `NF-08`, `NF-23`, `NF-34`).
Nessun file protetto da diritto d'autore di terzi è né deve essere incluso nel repository.

## Contenuto

- `documents/saggio-italiano.txt` — Testo in italiano con forme flesse (`studio`, `studiato`) per verificare lo stemming PostgreSQL `italian` (`NF-34`).
- `documents/english-study-notes.md` — Appunti Markdown in inglese con titoli `#` / `##` per verificare la conversione in EPUB e lo stemming `english` (`F-11`, `NF-34`).
- `documents/dispensa-chimica.html` — Pagina HTML5 con metadati `<title>`, `<meta name="author">` e `lang="it"`.
- `documents/racconto-pubblico-dominio.fb2` — Ebook FictionBook 2.0 XML valido con titolo, autore e lingua.
- `documents/appunti-storia.rtf` — Documento Rich Text Format (`.rtf`) valido.
- `hostile/malformed.pdf` — Intestazione `%PDF-1.7` con struttura interna corrotta (`NF-08`).
- `hostile/fake-extension.pdf` — Intestazione eseguibile Windows PE (`MZ`) rinominata `.pdf` (`F-11`, `NF-08`).

I campioni binari compatti (`PDF`, `PDF scansionato`, `EPUB`, `EPUB con <script>`, `EPUB con DRM`, `MOBI` / `AZW3` con e senza DRM, `DOCX con tabelle`, `ODT`, `CBZ`, `archivio zip-bomb` e `PDF protetto da password`) sono costruiti deterministicamente da `TestDocumentFixtures.java` nei test di integrazione per mantenere il repository snello e riproducibile.
