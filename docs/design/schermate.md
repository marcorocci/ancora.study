# Ancora — elenco delle schermate

Ogni file in `schermate/` è una schermata della bozza approvata. Colonna "Requisiti": gli ID della specifica (`docs/SPEC.md`) che la schermata mostra.

| File | Schermata | Dispositivo | Requisiti | Cosa guardare |
| --- | --- | --- | --- | --- |
| `Accesso.dc.html` | Registrazione | Telefono | F-01, F-02, F-06, F-07 | Logo, due dichiarazioni obbligatorie, Continua con Google |
| `PrimoAvvio.dc.html` | Primo avvio in tre passi | Telefono | F-62 | Barra dei passi, Salta, contenuto diverso per passo |
| `Libreria.dc.html` | Libreria | Telefono | F-11–F-14, F-23 | Continua a leggere, filtri, copertine generate, stato "in elaborazione" |
| `Aggiungi.dc.html` | Aggiungi un file o un link | Telefono | F-10, F-11, F-70–F-73 | Pannello dal basso, nota sui video YouTube, quote |
| `Dettaglio.dc.html` | Dettaglio di un libro | Telefono | F-14, F-32–F-34, F-50 | Schede Sottolineature, Note, Carte |
| `Main.dc.html` | Lettore con testo selezionato | Telefono | F-21, F-24, F-30–F-32 | Menu di selezione in basso (colori, Nota, Flashcard, Chiedi); tema scuro con la proprietà `tema` |
| `Traduzione.dc.html` | Lettore di un libro in inglese, dopo Traduci | Telefono | F-36 | Pulsante Traduci presente solo se la lingua del libro è diversa; riquadro della traduzione con motore usato |
| `Desktop.dc.html` | Lettore con pannello AI | Desktop | F-42–F-45, F-49 | Passaggio usato, risposta, Salva come nota, Crea flashcard, azioni rapide |
| `Video.dc.html` | Lettore video | Telefono | F-70, F-76–F-79 | Player, capitoli, velocità, Solo audio, trascrizione sincronizzata con riga corrente |
| `Studio.dc.html` | Studio | Telefono | F-52, F-53, F-55, F-56 | Carte di oggi, carte per contenuto, ultimi 30 giorni, promemoria |
| `Ripasso.dc.html` | Sessione di ripasso | Telefono | F-52, F-54 | Mostra risposta, citazione, Apri nel libro, quattro valutazioni con intervallo |
| `Cerca.dc.html` | Cerca | Telefono | F-35 | Risultati raggruppati per tipo, parola trovata evidenziata |
| `Profilo.dc.html` | Profilo e impostazioni | Telefono | F-04, F-05, F-40, F-41, F-49, F-56, F-57, F-71 | Spazio usato, lingue, chiavi AI, YouTube, promemoria, account |
| `LibreriaDesktop.dc.html` | Libreria | Desktop | F-13 | Barra laterale con tag, ricerca, Continua, griglia |
| `Admin.dc.html` | Amministrazione | Desktop | F-90–F-94 | Metriche della beta con obiettivi, lavori falliti, segnalazioni |

Schermate non disegnate (versioni desktop di Studio, Ripasso, Cerca, Profilo e Video; tema scuro fuori dal lettore; stati vuoti, di caricamento, di errore e offline): si ricavano da queste applicando `tokens.md` e le regole della sezione "Interfaccia e identità visiva" della specifica.
