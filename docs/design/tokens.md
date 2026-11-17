# Ancora — design token

Identità visiva confermata il 17 novembre 2026. Gli stessi valori, in forma leggibile da codice, sono in `tokens.json`: la configurazione di Tailwind (`theme.extend`) va generata da lì, senza valori scritti a mano nei componenti.

## Colori — tema chiaro (predefinito)

| Token | Valore | Uso |
| --- | --- | --- |
| `ink` | `#1F3A5F` | Colore primario: pulsanti principali, voce attiva della navigazione, menu di selezione, logo |
| `ink-hover` | `#152A45` | Hover e pressione dei pulsanti primari, link in hover |
| `ink-tint` | `#E8EDF4` | Riga corrente della trascrizione, badge informativi, sfondo icone |
| `on-ink` / `on-ink-muted` | `#FFFFFF` / `#C9D5E6` | Testo su sfondo `ink` |
| `amber` | `#F2B544` | Accento: azione principale della schermata (Riprendi, Inizia ripasso, Chiedi), barre di avanzamento, sottolineatura gialla |
| `amber-tint` / `amber-text` | `#FBEFD4` / `#6B4A08` | Contatori di carte in scadenza |
| `paper` | `#FAF8F3` | Sfondo dell'app |
| `surface` | `#FFFFFF` | Schede, campi, pannelli |
| `surface-muted` | `#F4F1EA` | Barre superiori e inferiori, segmented control, citazioni |
| `border` / `border-strong` / `divider` | `#E4DED3` / `#CFC8BB` / `#EFEAE0` | Bordi delle schede / bordi dei campi / separatori nelle liste |
| `text` / `text-muted` | `#1E2228` / `#5B6470` | Testo principale / secondario (contrasto almeno 4,5:1 su `paper`) |
| `success` / `danger` | `#2F6B3A` / `#8A2A18` | Stati positivi / azioni distruttive ed errori |
| `selection` | `rgba(31,58,95,0.16)` | Testo selezionato nel lettore |
| `overlay` | `rgba(18,20,23,0.45)` | Sfondo dietro pannelli modali |

## Colori — tema scuro

| Token | Valore |
| --- | --- |
| `paper` | `#121417` |
| `surface` | `#181B1F` |
| `border` | `#2C3137` |
| `text` / `text-muted` | `#E7E3DA` / `#A3ACB7` |
| `ink` (su scuro) | `#8FB3E0` |
| `selection` | `rgba(127,178,229,0.34)` |

Il menu di selezione resta `ink` con testo bianco in entrambi i temi. Il tema segue il sistema, con scelta manuale nelle impostazioni (NF-33).

## Colori delle sottolineature

| Colore | Pieno (pallini del menu) | Sfondo sul testo, chiaro | Sfondo sul testo, scuro |
| --- | --- | --- | --- |
| Giallo | `#F2B544` | `rgba(242,181,68,0.40)` | `rgba(242,181,68,0.32)` |
| Verde | `#7CC47F` | `rgba(124,196,127,0.35)` | `rgba(124,196,127,0.28)` |
| Blu | `#7FB2E5` | `rgba(127,178,229,0.35)` | `rgba(127,178,229,0.30)` |
| Rosa | `#EE9BBB` | `rgba(238,155,187,0.35)` | `rgba(238,155,187,0.28)` |

## Caratteri

- **Interfaccia:** Inter 400, 500, 600, 700.
- **Lettura** (testo di libri, trascrizioni, citazioni, domande delle carte): Literata 400, 600 e corsivo.
- Entrambi open source (SIL OFL), serviti dal nostro server (niente Google Fonts in produzione, NF-23).
- **Scala:** 11, 12, 13, 14, 15, 16, 18, 20, 22, 26, 28, 30 px. Titoli di schermata 28 px / 700; titoli di sezione 15–16 px / 600; etichette di gruppo 12 px / 600 maiuscolo con spaziatura 0,08 em.
- **Testo di lettura:** 19 px con interlinea 1,65 sul telefono; 21 px con interlinea 1,7 su desktop; regolabile dall'utente (F-21).

## Forme, spazi, ombre

- **Angoli:** 8 px (elementi piccoli, copertine), 10 px (pulsanti dentro barre), 12 px (pulsanti, campi, schede), 16 px (schede in evidenza, menu di selezione), 20 px (bordo superiore dei pannelli dal basso), pillola per chip e tag.
- **Spaziatura:** 4, 8, 12, 16, 20, 24, 32, 40 px; margine laterale delle schermate su telefono 20 px.
- **Ombre:** quasi assenti. `card` per le carte di ripasso, `floating` per il menu di selezione, `sheet` per i pannelli dal basso.
- **Aree di tocco:** almeno 44 × 44 px.

## Struttura

- **Telefono** (riferimento 390 px): intestazione 56 px, barra di navigazione in basso 76 px con Libreria, Studio, Cerca, Profilo. Il lettore e il ripasso sono a schermo intero, senza barra.
- **Da 768 px:** la barra in basso diventa una barra laterale di 220–260 px.
- **Desktop:** colonna di lettura al massimo 680 px; pannello AI a destra di 360–440 px.

## Icone e logo

- Icone a tratto, spessore 2, 18–22 px: usare Lucide (stesso stile delle bozze).
- Logo: `logo.svg` (àncora in `ink` con la sottolineatura in `amber`); scritta "ancora" in Literata 600, minuscolo.

## Tono dei testi

Si dà del tu; frasi brevi; incoraggiante senza gamification invadente; nessun meccanismo che spinga a restare nell'app contro l'interesse dell'utente.
