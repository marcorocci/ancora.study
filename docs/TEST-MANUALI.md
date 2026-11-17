# Checklist dei test manuali (`TEST-MANUALI.md`)

Questo documento raccoglie le verifiche manuali che Marco esegue alla fine di ogni fase prima di approvare l'unione su `master`.

---

## Fase 0 — Fondamenta

**Obiettivo ("Fatto quando"):** su una VPS pulita `docker compose up` espone l'app in HTTPS con health check verde e la CI è verde. Requisiti: `NF-01`, `NF-32`, `NF-33`, `NF-41`–`NF-44`.

### A. Verifica in locale o staging — Desktop (1280 px+)

- [ ] Aprendo l'app su desktop compare a sinistra la barra laterale (`ancora` con logo, voci **Libreria**, **Studio**, **Cerca**, **Profilo**, sezione **Tag**) e a destra la schermata **Libreria** nello stato vuoto.
- [ ] Aprendo gli Strumenti Sviluppatore del browser (scheda **Console** e scheda **Rete / Network**):
  - [ ] non c'è **nessun errore in console**;
  - [ ] non parte **nessuna richiesta verso Google Fonts o CDN esterne** (i caratteri `Inter` e `Literata` arrivano dallo stesso server dell'app).
- [ ] Cliccando su **Studio**, **Cerca** e **Profilo** la voce attiva si evidenzia e il titolo della schermata cambia subito senza ricaricare la pagina.
- [ ] In **Libreria**, cliccando su **Aggiungi** si apre il pannello modale *Aggiungi alla libreria* e si richiude sia con la `X` sia con il tasto `Esc`.
- [ ] In **Profilo**:
  - [ ] cliccando su **English** tutti i testi dell'interfaccia e del menu passano subito in inglese (`Library`, `Study`, `Search`, `Profile`) e `<html lang="en">` si aggiorna (`NF-32`); tornando su **Italiano** tutto torna in italiano;
  - [ ] cliccando su **Scuro** lo sfondo passa a `#121417` con testi leggibili (`NF-33`); cliccando su **Chiaro** torna a `#FAF8F3`; cliccando su **Sistema** segue l'impostazione del sistema operativo.

### B. Verifica su Telefono (iPhone Safari / Android Chrome o viewport 390 × 844 px)

- [ ] A larghezza `390 px` la barra laterale scompare e compare in basso la barra di navigazione fissa alta `76 px` con le quattro icone (**Libreria**, **Studio**, **Cerca**, **Profilo**).
- [ ] Tutti i pulsanti, filtri a pillola e voci della barra inferiore si toccano comodamente con il pollice (almeno `44 × 44 px`, `NF-30`) senza scorrimento orizzontale indesiderato della pagina.
- [ ] In **Libreria**, toccando il pulsante `+` in alto a destra si apre il foglio dal basso (*bottom sheet*) *Aggiungi alla libreria*.
- [ ] Disattivando temporaneamente il Wi-Fi / dati mobili (o selezionando *Offline* negli Strumenti Sviluppatore), compare in alto l'avviso di assenza rete; riattivando la connessione l'avviso scompare.

### C. Verifica su VPS e CI (`NF-01`, `NF-41`–`NF-44`)

- [ ] Su GitHub, nella scheda **Actions**, i tre job (`Backend`, `Frontend`, `Infra`) sono tutti verdi ✅.
- [ ] Seguendo [docs/MANUALE-VPS.md](MANUALE-VPS.md) sulla VPS:
  - [ ] `http://ancora.study` reindirizza con `301` a `https://ancora.study` e la risposta contiene l'header `Strict-Transport-Security` (`NF-01`);
  - [ ] `https://ancora.study/actuator/health` risponde `{"status":"UP"}` (`NF-41`);
  - [ ] `https://ancora.study/api/v1/system/status` risponde `200 OK` con `"application":"ancora"` e lingue `["it","en"]`;
  - [ ] i virtual host preesistenti sulla VPS (Webmin, Calibre, altri siti Apache) continuano a funzionare senza interruzioni;
  - [ ] nessun servizio interno (`5432`, `8080`, `3000`, `3900`, `8000`, `3001`) è raggiungibile dall'esterno sull'IP pubblico della VPS (sono in ascolto solo su `127.0.0.1` o rete interna Docker);
  - [ ] **Umami** non imposta alcun cookie nel browser visitando `https://ancora.study` (`NF-44`);
  - [ ] **GlitchTip** è raggiungibile dall'amministratore e pronto a ricevere eventuali errori con DSN configurato (`NF-43`).
