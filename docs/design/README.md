# docs/design — riferimento visivo di Ancora

Questa cartella è il riferimento visivo approvato per l'app. Va letta insieme a `docs/SPEC.md`.

## Contenuto

- `tokens.md` e `tokens.json`: colori, caratteri, angoli, spazi, ombre, misure. Unica fonte dei valori visivi.
- `schermate.md`: elenco delle schermate con i requisiti collegati.
- `schermate/*.dc.html`: le schermate della bozza.
- `logo.svg`: il logo.

## Regole per l'AI che sviluppa

1. **Riferimento, non codice da copiare.** Ricostruisci ogni schermata con React, Tailwind CSS e Radix UI come da specifica. Non importare né eseguire i file `.dc.html` nell'app.
2. **Cosa rispettare:** disposizione degli elementi, gerarchia, ordine delle azioni, testi dell'interfaccia, misure e colori. Le differenze vanno motivate nella pull request.
3. **Valori solo dai token.** La configurazione di Tailwind si genera da `tokens.json`; nei componenti niente colori o misure scritti a mano.
4. **Dati di esempio.** Titoli, numeri, nomi e testi delle lezioni nelle bozze sono inventati: nell'app arrivano dall'API.
5. **Comportamento vs aspetto.** Se una bozza e la specifica non coincidono, per il comportamento vale la specifica, per l'aspetto vale la bozza. Un conflitto vero si segnala a Marco.
6. **Accessibilità.** Le bozze usano già elementi reali (`button`, `a`, `label`, `role="switch"`, `aria-label`): mantienili nella versione React.

## Come leggere un file `.dc.html`

È un normale file HTML con stili in linea, più tre convenzioni:

- `{{nome}}` è un valore calcolato nella classe `Component` in fondo al file (metodo `renderVals()`): per esempio i colori del tema chiaro e scuro nel lettore.
- `<sc-for list="{{x}}" as="y">` ripete il contenuto per ogni elemento di una lista; `<sc-if value="{{cond}}">` lo mostra solo se la condizione è vera.
- `<a href="Altra.dc.html">` indica la navigazione tra schermate; `onClick="{{funzione}}"` un'interazione (per esempio Mostra risposta nel ripasso).

Per vedere le schermate disegnate e provarne la navigazione, Marco può aprire la bozza originale su claude.ai (link in `docs/SPEC.md`).
