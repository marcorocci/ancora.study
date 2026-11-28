# Modello per i piani di implementazione

Copia questo file in `docs/` (es. `docs/fase-16.md`) e compila ogni sezione. Una sezione che non si applica si scrive comunque, con «Non si applica: …» e il motivo: così si vede che la domanda è stata considerata.

Le domande nascono dagli errori trovati nei piani della Fase 15 (`docs/pro.md`) e della Fase 14A, segnati tra parentesi.

**Regola delle prove:** ogni affermazione sul codice esistente («l'endpoint X restituisce già Y») ha il link `file:riga` alla funzione letta per intero. Ciò che non è verificato si scrive come **[Assunzione]** e ha una prova pratica nel primo passo dell'esecuzione. (Fase 14A: «la sincronizzazione supporta già le posizioni» era vero sul server, ma il client le scartava e oltre 200 righe i dati si perdevano.)

---

## 1. Obiettivo e requisiti

- Cosa si costruisce e per chi, in due o tre frasi.
- Requisiti coinvolti, **già definiti in `SPEC.md`** con ID e criterio di accettazione. Un ID citato ma non definito è un errore del piano (in Fase 15: `F-150`–`F-157` erano citati ma assenti da `SPEC.md`).
- Decisioni già prese con Marco e decisioni ancora aperte.

## 2. Regole che devono restare sempre vere (invarianti)

Elenca le regole che nessun percorso del codice può violare. Ognuna diventa almeno un test automatico.

- Esempio: «il piano dell'utente si ricalcola sempre e solo da `billing_subscriptions`».
- Esempio: «al ritorno a Free nessun contenuto viene bloccato o eliminato».

## 3. Dati esistenti e migrazione

- Quali righe esistono già in produzione e in che stato?
- Dopo la migrazione rispettano le regole della sezione 2? (Fase 15: gli account già Pro sarebbero tornati Free al primo ricalcolo, perché mancava la riga sorgente.)
- La migrazione è idempotente? Come si torna indietro?
- Vale anche per i dati salvati nel browser degli utenti (IndexedDB, `localStorage`, cache del service worker).

## 4. Codice riusato

Per ogni endpoint, servizio o funzione esistente che il piano riusa:

- L'hai letto per intero? Link `file:riga`.
- Ha limiti, paginazione o cursori? Il chiamante li gestisce tutti? (Fase 14A: `GET /api/v1/sync` limitava a 200 righe per tipo e il client ignorava `hasMore`.)
- Ha effetti nascosti, come scritture dentro una lettura? (Fase 14A: chiedere l'URL firmato aggiornava `last_opened_at`, quindi un download avrebbe cambiato l'ordine della Libreria.)
- Il client usa tutti i campi che servono, o ne ignora qualcuno? (Fase 14A: le posizioni di lettura restituite dalla sincronizzazione venivano scartate.)

## 5. Sistemi esterni: stati reali

Per ogni servizio esterno (Paddle, OpenAI, Google, Mailgun, storage S3, API del browser…):

- Stati e transizioni **verificati sulla documentazione ufficiale o nella sandbox**, non a memoria. (Fase 15: i rimborsi Paddle nascono `pending_approval`, non `approved`.)
- Payload reali salvati come fixture per i test.
- Limiti, quote e costi, con la fonte.
- Per le API del browser: da quale versione sono supportate, con quale ripiego per gli altri. (Fase 14A: `createWritable()` di OPFS esiste su Safari solo dalla versione 26.)

## 6. Casi di errore

Per ogni passaggio che scrive dati o chiama un servizio esterno, rispondi:

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| … | … | … | … | … |

(Fase 15: la riga anti-duplicato dei webhook doveva stare nella stessa transazione dell'elaborazione, altrimenti il nuovo tentativo di Paddle dopo un errore veniva scartato.)

## 7. Tempo e versioni

- Il dato può cambiare sul server mentre l'operazione è in corso? Come te ne accorgi (ETag, versione) e cosa fai? (Fase 14A: l'OCR riscrive lo stesso file; un download a blocchi a cavallo dell'OCR avrebbe salvato un PDF corrotto come pronto.)
- Cosa succede quando esce un aggiornamento dell'app? (Fase 14A: i nomi dei file del frontend cambiano a ogni rilascio, quindi il codice dei lettori messo in cache per l'offline andava rimesso in cache dopo ogni aggiornamento.)
- Rete lenta o server irraggiungibile, non solo rete assente: c'è un tempo massimo? `502/503/504` e risposte non-JSON come sono trattati? (Fase 14A: senza tempo massimo l'app restava bloccata sul caricamento con segnale debole; con il server giù mandava al login.)
- Scadenze in gioco (URL firmati, sessioni, token): cosa succede se scadono a metà?

## 8. Limiti del dispositivo e budget misurati

- Memoria: si carica mai un file intero in RAM? (Fase 14A: il ripiego IndexedDB salvava un file in un solo record, cioè centinaia di MB in memoria su iPhone vecchi.)
- Spazio: quanto ne serve, cosa succede quando finisce?
- Browser: quali sono i più vecchi supportati e cosa manca su di loro?
- Budget numerici toccati (bundle iniziale `NF-20`, tempi `NF-26`, quote): **valore misurato oggi** con il comando usato, e stima dopo la modifica. (Fase 14A: bundle iniziale 176,4 KB; aggiungere Dexie alle pagine iniziali portava a circa 210 KB, oltre i 200 KB.)

## 9. Risorse condivise e interazioni tra funzioni

- Quali limiti, contatori, code, budget o lock tocca questa funzione?
- Chi altro li usa già? Un'altra funzione può bloccarla o essere bloccata? (Fase 15: contare le trascrizioni nel limite di 2 richieste AI simultanee avrebbe bloccato il Tutor.)
- Ogni prenotazione o lock viene **rilasciato in tutti i percorsi**, errori di validazione compresi?

## 10. Punti di ingresso dell'utente

Da dove può arrivare l'utente a questa funzione?

- Loggato / non loggato / sessione scaduta / offline.
- Da link in un'email (nostra o di un fornitore), da telefono, da PWA installata, da un altro tab.
- Cosa succede ai parametri dell'URL in ogni caso? (Fase 15: il link di pagamento nelle email di Paddle perdeva `_ptxn` passando dal login.)

## 11. Processi e configurazione

- In quali processi gira il codice: `backend-api`, `backend-worker`, job pianificati, frontend, service worker, landing?
- Ogni processo riceve le variabili d'ambiente che gli servono? Elencale per processo (`.env.example`, `docker-compose.yml`, `docker-compose.local.yml`). (Fase 15: il worker esegue le trascrizioni Pro e calcola il loro costo, quindi gli servivano chiave e tariffa.)
- CSP, rate limit, CSRF e permessi per ogni nuovo endpoint o script esterno.

## 12. Sicurezza e privacy

- Segreti: dove stanno, chi li vede, come si oscurano nei log (`LogSanitizer`).
- Dati personali nuovi, anche salvati sul dispositivo dell'utente: export GDPR (F-05), eliminazione account (F-04), informativa e fornitori in `SPEC.md`. (Fase 14A: i contenuti scaricati restano sul dispositivo non cifrati e l'informativa doveva dirlo.)

## 13. Verifica

- Test per ogni regola della sezione 2 e per ogni riga delle tabelle delle sezioni 6 e 7.
- Test dei percorsi di errore e, dove c'è concorrenza, test ripetuti (stress).
- Test dei limiti: più righe del limite di pagina, file più grandi della soglia, browser senza l'API recente.
- Controlli di qualità da eseguire (vedi `CLAUDE.md`, «Controlli prima di dichiarare finito»).
- Cosa si prova a mano, su desktop e su telefono (390 px).

## 14. Domande aperte

Tutto ciò che il piano non sa ancora. Vanno chiuse con Marco **prima** dell'esecuzione, non scoperte durante.

## 15. Revisione critica

Prima della consegna a Marco il piano viene rivisto da un agente separato che non l'ha scritto, con il compito di trovare problemi leggendo il codice. Qui si elenca cosa ha trovato e come è stato corretto. «Nessun problema trovato» si scrive solo se è vero.
