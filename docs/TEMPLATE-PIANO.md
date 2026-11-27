# Modello per i piani di implementazione

Copia questo file in `docs/` (es. `docs/fase-16.md`) e compila ogni sezione. Una sezione che non si applica si scrive comunque, con «Non si applica: …» e il motivo: così si vede che la domanda è stata considerata.

Le domande nascono dagli errori trovati nel piano della Fase 15 (`docs/pro.md`), segnati tra parentesi.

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

## 4. Sistemi esterni: stati reali

Per ogni servizio esterno (Paddle, OpenAI, Google, Mailgun…):

- Stati e transizioni **verificati sulla documentazione ufficiale o nella sandbox**, non a memoria. (Fase 15: i rimborsi Paddle nascono `pending_approval`, non `approved`.)
- Payload reali salvati come fixture per i test.
- Limiti, quote e costi, con la fonte.

## 5. Casi di errore

Per ogni passaggio che scrive dati o chiama un servizio esterno, rispondi:

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| … | … | … | … | … |

(Fase 15: la riga anti-duplicato dei webhook doveva stare nella stessa transazione dell'elaborazione, altrimenti il nuovo tentativo di Paddle dopo un errore veniva scartato.)

## 6. Risorse condivise e interazioni tra funzioni

- Quali limiti, contatori, code, budget o lock tocca questa funzione?
- Chi altro li usa già? Un'altra funzione può bloccarla o essere bloccata? (Fase 15: contare le trascrizioni nel limite di 2 richieste AI simultanee avrebbe bloccato il Tutor.)
- Ogni prenotazione o lock viene **rilasciato in tutti i percorsi**, errori di validazione compresi?

## 7. Punti di ingresso dell'utente

Da dove può arrivare l'utente a questa funzione?

- Loggato / non loggato / sessione scaduta.
- Da link in un'email (nostra o di un fornitore), da telefono, da PWA installata, da un altro tab.
- Cosa succede ai parametri dell'URL in ogni caso? (Fase 15: il link di pagamento nelle email di Paddle perdeva `_ptxn` passando dal login.)

## 8. Processi e configurazione

- In quali processi gira il codice: `backend-api`, `backend-worker`, job pianificati, frontend, landing?
- Ogni processo riceve le variabili d'ambiente che gli servono? Elencale per processo (`.env.example`, `docker-compose.yml`, `docker-compose.local.yml`). (Fase 15: il worker esegue le trascrizioni Pro e calcola il loro costo, quindi gli servivano chiave e tariffa.)
- CSP, rate limit, CSRF e permessi per ogni nuovo endpoint o script esterno.

## 9. Sicurezza e privacy

- Segreti: dove stanno, chi li vede, come si oscurano nei log (`LogSanitizer`).
- Dati personali nuovi: export GDPR (F-05), eliminazione account (F-04), informativa e fornitori in `SPEC.md`.

## 10. Verifica

- Test per ogni regola della sezione 2 e per ogni riga della tabella della sezione 5.
- Test dei percorsi di errore e, dove c'è concorrenza, test ripetuti (stress).
- Controlli di qualità da eseguire (vedi `CLAUDE.md`, «Controlli prima di dichiarare finito»).
- Cosa si prova a mano, su desktop e su telefono (390 px).

## 11. Domande aperte

Tutto ciò che il piano non sa ancora. Vanno chiuse con Marco **prima** dell'esecuzione, non scoperte durante.
