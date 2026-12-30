import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, '../public/guides');
mkdirSync(outDir, { recursive: true });

const CARDS = [
  {
    file: 'notebooklm-it.png',
    lang: 'it',
    tag: 'CONFRONTO · ANCORA VS NOTEBOOKLM',
    title: 'Il libro resta aperto al centro',
    subtitle: 'Leggi PDF da 200 MB anche offline, verifica ogni citazione [p. X ↗] e memorizza con FSRS.',
    leftTitle: 'SORGENTI DEL PROGETTO',
    leftItems: ['✓ Manuale Algoritmi · Offline', '✓ Slide OCR Grafi · 38 pag.', '✓ Lezione YouTube · 42 min'],
    midTitle: 'Pag. 658 · Lettura reale + Evidenziatore',
    midBody: 'Ad ogni iterazione estrae il vertice u con stima minima d[u] tramite coda di priorità e rilassa gli archi uscenti.',
    midChip: '4 colori · Note · OCR 5 lingue',
    rightTitle: 'TUTOR CITATO & FSRS',
    rightBody: 'Le slide d’esame richiedono Heap Binario: complessità O((V + E) log V).',
    rightCites: ['📖 Slide Grafi · p. 14 ↗', '📘 Manuale · p. 658 ↗'],
    rightBadge: '✓ Export Markdown & Anki .apkg · Server UE',
  },
  {
    file: 'notebooklm-en.png',
    lang: 'en',
    tag: 'COMPARISON · ANCORA VS NOTEBOOKLM',
    title: 'Your textbook stays open at the center',
    subtitle: 'Read 200 MB PDFs offline, jump straight to [p. X ↗] citations, and retain with FSRS.',
    leftTitle: 'PROJECT SOURCES',
    leftItems: ['✓ Algorithms Textbook · Offline', '✓ OCR Graph Slides · 38 pp.', '✓ YouTube Lecture · 42 min'],
    midTitle: 'Page 658 · Real Reader + Highlights',
    midBody: 'At each step it extracts vertex u with minimum estimate d[u] from a priority queue and relaxes outgoing edges.',
    midChip: '4 colors · Notes · 5-lang OCR',
    rightTitle: 'CITED TUTOR & FSRS',
    rightBody: 'Your exam slides require a Binary Heap: overall running time O((V + E) log V).',
    rightCites: ['📖 Graph Slides · p. 14 ↗', '📘 Textbook · p. 658 ↗'],
    rightBadge: '✓ Open Markdown & Anki .apkg · EU Hosting',
  },
  {
    file: 'pdf-it.png',
    lang: 'it',
    tag: 'PDF 200 MB · RITAGLIO MATEMATICO ✂️',
    title: 'Ritaglia equazioni e grafici dal PDF',
    subtitle: 'Streaming HTTP Range in 2 secondi, OCR per dispense scansionate e spiegazioni passo-passo in KaTeX.',
    leftTitle: 'INDICE & RICERCA',
    leftItems: ['Cap. 4 — Ricorrenze', '✓ 4.5 Teorema Master (p. 97)', 'Cap. 24 — Cammini minimi'],
    midTitle: '4.5 Teorema Master · Area ritagliata ✂️',
    midBody: 'T(n) = 2 T(n / 2) + Θ(n log n)  ⇒  Caso 2 esteso (k = 1)',
    midChip: 'HTTP Range · 200 MB · Offline ✓',
    rightTitle: 'TUTOR VISIVO (KATEX)',
    rightBody: '1. Confronta f(n) = n log n con n^(log₂ 2) = n¹.\n2. Soluzione asintotica chiusa: T(n) = Θ(n log² n).',
    rightCites: ['✂️ Salvato nel Quaderno · p. 97 ↗'],
    rightBadge: '✓ BYOK cifrato o crediti Pro inclusi',
  },
  {
    file: 'pdf-en.png',
    lang: 'en',
    tag: '200 MB PDF · VISUAL MATH SNIP ✂️',
    title: 'Snip equations & diagrams straight off PDFs',
    subtitle: '2-second HTTP Range streaming, built-in OCR for scans, and step-by-step KaTeX derivations.',
    leftTitle: 'OUTLINE & SEARCH',
    leftItems: ['Ch. 4 — Recurrences', '✓ 4.5 Master Theorem (p. 97)', 'Ch. 24 — Shortest Paths'],
    midTitle: '4.5 Master Theorem · Cropped Region ✂️',
    midBody: 'T(n) = 2 T(n / 2) + Θ(n log n)  ⇒  Extended Case 2 (k = 1)',
    midChip: 'HTTP Range · 200 MB · Offline ✓',
    rightTitle: 'VISUAL TUTOR (KATEX)',
    rightBody: '1. Compare f(n) = n log n against n^(log₂ 2) = n¹.\n2. Closed-form bound: T(n) = Θ(n log² n).',
    rightCites: ['✂️ Saved to Notebook · p. 97 ↗'],
    rightBadge: '✓ Encrypted BYOK or included Pro credits',
  },
  {
    file: 'fsrs-it.png',
    lang: 'it',
    tag: 'FSRS OFFLINE · ANKI .APKG & OBSIDIAN',
    title: 'Da evidenziazioni PDF a carte FSRS in 2 tocchi',
    subtitle: 'Ogni carta D/R o Cloze resta ancorata alla pagina reale [p. X ↗] e si esporta in Anki .apkg e Markdown.',
    leftTitle: 'FILTRI EXPORT LIBERO',
    leftItems: ['✓ Pacchetto nativo Anki .apkg', '✓ Tabella Anki .tsv + #tag', '✓ Quaderno Markdown .md'],
    midTitle: 'Carta Cloze · Ripasso FSRS Offline',
    midBody: 'Complessità di Dijkstra con {{Heap Binario}} su lista di adiacenza: O((V + E) log V) con w(u, v) ≥ 0.',
    midChip: 'Ripeti 10m · Difficile 2g · Bene 6g · Facile 15g',
    rightTitle: 'ANCORA ALLA FONTE',
    rightBody: 'Un clic riapre esattamente il passaggio evidenziato sul libro o il secondo esatto della videolezione.',
    rightCites: ['📖 Apri nel libro · Slide p. 14 ↗'],
    rightBadge: '✓ 100% gratis anche senza chiave AI',
  },
  {
    file: 'fsrs-en.png',
    lang: 'en',
    tag: 'OFFLINE FSRS · ANKI .APKG & OBSIDIAN',
    title: 'PDF highlights to FSRS flashcards in 2 taps',
    subtitle: 'Every Q&A or Cloze card stays anchored to its real page [p. X ↗] and exports to Anki .apkg & Markdown.',
    leftTitle: 'ZERO LOCK-IN EXPORTS',
    leftItems: ['✓ Native Anki .apkg package', '✓ Anki .tsv deck + #tags', '✓ Clean Obsidian Markdown .md'],
    midTitle: 'Cloze Card · Offline FSRS Review',
    midBody: 'Dijkstra time complexity with {{Binary Heap}} on adjacency lists: O((V + E) log V) for w(u, v) ≥ 0.',
    midChip: 'Again 10m · Hard 2d · Good 6d · Easy 15d',
    rightTitle: 'LIVE SOURCE ANCHOR',
    rightBody: 'One tap reopens the exact highlighted passage in your PDF or the exact timestamp in a lecture.',
    rightCites: ['📖 Open in book · Slides p. 14 ↗'],
    rightBadge: '✓ 100% free even with zero AI key',
  },
  {
    file: 'exam-feynman-it.png',
    lang: 'it',
    tag: 'METODO FEYNMAN INVERSO & MODALITÀ ESAME',
    title: 'Spiega senza sbirciare. Arriva pronto all’appello.',
    subtitle: 'Velo opaco anti-sbirciata con semaforo citato + piano giornaliero e termometro FSRS sull’Indice.',
    leftTitle: 'TERMOMETRO FSRS (ESAME -14g)',
    leftItems: ['● Cap. 22 BFS/DFS · 91% Stabile', '● Cap. 24 Dijkstra · 64% Rinforza', '● Cap. 25 Flusso · 38% Priorità'],
    midTitle: 'Velo Anti-Sbirciata Attivo · Feynman',
    midBody: 'Il testo è oscurato finché spieghi a parole tue. L’AI verifica la risposta solo sulle pagine studiate.',
    midChip: '18 pag/giorno · 15 carte FSRS · 0 crediti AI per il piano',
    rightTitle: 'SEMAFORO ANCORATO AL LIBRO',
    rightBody: '✅ Centrato: Heap Binario e rilassamento\n⚠ Precisa: O((V+E) log V)\n✕ Omesso: pesi w(u,v) ≥ 0',
    rightCites: ['📖 Verifica sul testo · p. 658 ↗', '+ Genera carte sulle lacune'],
    rightBadge: '✓ Pass Sessione 19 € / 90 gg senza rinnovo',
  },
  {
    file: 'exam-feynman-en.png',
    lang: 'en',
    tag: 'REVERSE FEYNMAN & EXAM MODE',
    title: 'Explain without peeking. Pace straight to exam day.',
    subtitle: 'Opaque anti-peek veil with cited traffic-light checks + deterministic daily plan & FSRS TOC thermometer.',
    leftTitle: 'FSRS THERMOMETER (EXAM -14d)',
    leftItems: ['● Ch. 22 BFS/DFS · 91% Solid', '● Ch. 24 Dijkstra · 64% Reinforce', '● Ch. 25 Max Flow · 38% Priority'],
    midTitle: 'Anti-Peek Veil Active · Reverse Feynman',
    midBody: 'The page stays veiled while you explain in your own words. AI checks strictly against your real pages.',
    midChip: '18 pp./day · 15 FSRS cards · Zero AI cost for plan',
    rightTitle: 'BOOK-GROUNDED FEEDBACK',
    rightBody: '✅ Nailed: Binary Heap & relaxation\n⚠ Refine: O((V+E) log V)\n✕ Missed: weights w(u,v) ≥ 0',
    rightCites: ['📖 Check in book · p. 658 ↗', '+ Generate gap flashcards'],
    rightBadge: '✓ €19 / 90d Exam Pass · No auto-renewal',
  },
  {
    file: 'ocr-anki-it.png',
    lang: 'it',
    tag: 'OCR PDF SCANSIONATI · OFFLINE & ANKI .APKG',
    title: 'Dispense fotocopiate, studio offline e zero lock-in',
    subtitle: 'OCR in 5 lingue su server UE, download a blocchi da 2 MB (OPFS/IndexedDB) ed export nativo Anki .apkg.',
    leftTitle: 'PIPELINE INTEGRATA (FREE)',
    leftItems: ['1. Rilevamento PDF scansionato', '2. OCR Tesseract (IT/EN/FR/DE/ES)', '3. Indice full-text + Studio AI'],
    midTitle: 'Modalità Aereo · Avvio Offline a Freddo',
    midBody: 'Interi PDF, EPUB e audio/video caricati salvati sul dispositivo in blocchi da 2 MB con verifica ETag.',
    midChip: 'OPFS + IndexedDB · iOS, Android, Desktop',
    rightTitle: 'SYNC & EXPORT PORTABILE',
    rightBody: 'Evidenziazioni, posizione e valutazioni FSRS fatte in treno si riallineano appena torni online.',
    rightCites: ['📦 Esporta Anki (.apkg / .tsv)', '📝 Esporta Markdown (.md) & ZIP'],
    rightBadge: '✓ Tutto incluso già nel Piano Free (0 €)',
  },
  {
    file: 'ocr-anki-en.png',
    lang: 'en',
    tag: 'SCANNED PDF OCR · FULL OFFLINE & ANKI .APKG',
    title: 'Scanned handouts, cold-start offline & zero lock-in',
    subtitle: '5-language EU OCR, 2 MB chunked device downloads (OPFS/IndexedDB), and native Anki .apkg export.',
    leftTitle: 'BUILT-IN PIPELINE (FREE)',
    leftItems: ['1. Automatic scan detection', '2. Tesseract OCR (EN/IT/FR/DE/ES)', '3. Full-text search + AI chunks'],
    midTitle: 'Airplane Mode · Cold-Start Offline PWA',
    midBody: 'Full PDFs, EPUBs, and uploaded audio/video stored on device in 2 MB chunks with ETag integrity checks.',
    midChip: 'OPFS + IndexedDB · iOS, Android, Desktop',
    rightTitle: 'AUTO-SYNC & OPEN EXPORT',
    rightBody: 'Every highlight, reading spot, and FSRS review made offline syncs cleanly the moment you reconnect.',
    rightCites: ['📦 Export Anki (.apkg / .tsv)', '📝 Export Markdown (.md) & ZIP'],
    rightBadge: '✓ All included on the Free Plan (€0)',
  },
  {
    file: 'youtube-playlist-it.png',
    lang: 'it',
    tag: 'PLAYLIST YOUTUBE · SOTTOTITOLI .SRT/.VTT & FSRS',
    title: 'Un intero videocorso YouTube in 1 Progetto',
    subtitle: 'Import selettivo fino a 100 lezioni, abbinamento multiplo .srt/.vtt e player integrato accanto a PDF e AI.',
    leftTitle: 'PROGETTO CORSO (24 LEZ.)',
    leftItems: ['▶ Lez. 04 — Cammini minimi · .vtt ✓', '✓ Lez. 05 — Bellman-Ford · .vtt ✓', '✓ Slide Corso Grafi · PDF 38 pag.'],
    midTitle: 'Player 16:9 integrato + Trascrizione cliccabile',
    midBody: '[18:42] «Attenzione: con un solo arco negativo l’invariante golosa cade e serve Bellman-Ford.»',
    midChip: 'Batch .srt/.vtt a costo 0 · Player ufficiale YouTube',
    rightTitle: 'TUTOR CITATO & CARTE FSRS',
    rightBody: 'La lezione conferma il vincolo w(u,v) ≥ 0 dimostrato nel manuale e lo collega alle slide d’esame.',
    rightCites: ['🎬 Lezione 04 · 18:42 ↗', '📘 Manuale · p. 658 ↗'],
    rightBadge: '✓ Incluso nel Piano Free · Zero disordine in Libreria',
  },
  {
    file: 'youtube-playlist-en.png',
    lang: 'en',
    tag: 'YOUTUBE PLAYLISTS · BATCH .SRT/.VTT & FSRS',
    title: 'Turn a full YouTube course into 1 Study Project',
    subtitle: 'Import up to 100 lectures in order, batch-match .srt/.vtt subtitles, and watch beside PDFs & cited AI.',
    leftTitle: 'COURSE PROJECT (24 EP.)',
    leftItems: ['▶ Lec. 04 — Shortest Paths · .vtt ✓', '✓ Lec. 05 — Bellman-Ford · .vtt ✓', '✓ Graph Course Slides · 38 pp. PDF'],
    midTitle: 'Embedded 16:9 Player + Clickable Transcript',
    midBody: '[18:42] “Watch out: a single negative-weight edge breaks the greedy invariant; switch to Bellman-Ford.”',
    midChip: 'Zero-cost batch .srt/.vtt · Official YouTube player',
    rightTitle: 'CITED TUTOR & FSRS CARDS',
    rightBody: 'The lecture matches the w(u,v) ≥ 0 proof in your textbook and links directly to your exam slides.',
    rightCites: ['🎬 Lecture 04 · 18:42 ↗', '📘 Textbook · p. 658 ↗'],
    rightBadge: '✓ Included on Free Plan · Zero Library clutter',
  },
  {
    file: 'exam-calculator-it.png',
    lang: 'it',
    tag: 'STRUMENTO GRATUITO · CALCOLATORE PIANO ESAME',
    title: 'Quante pagine al giorno fino all’esame?',
    subtitle: 'Imposta data appello, pagine o capitoli e buffer ripasso: ottieni un piano in 3 fasi esportabile in Markdown.',
    leftTitle: 'PARAMETRI ESAME',
    leftItems: ['📅 Appello tra 21 giorni', '📚 220 pagine · 5 gg / settimana', '🛡 4 giorni finali solo ripasso'],
    midTitle: 'Ritmo sostenibile · 3 fasi bilanciate',
    midBody: 'Fase 1: Lettura attiva (140 pag.) · Fase 2: Feynman & FSRS (80 pag.) · Fase 3: Buffer solo ripasso (4 gg).',
    midChip: '20 pag/giorno · ~1h 20m/giorno · Zero login',
    rightTitle: 'EXPORT & MODALITÀ ESAME',
    rightBody: 'Copia la checklist settimanale per Obsidian/Notion o salva in PDF A4.\nVuoi il piano vivo sui tuoi PDF? Apri Ancora.',
    rightCites: ['📋 Copia Markdown (.md) / Stampa PDF', '🎯 Prova la Modalità Esame in Demo ↗'],
    rightBadge: '✓ 100% gratuito nel browser · Zero dati inviati',
  },
  {
    file: 'exam-calculator-en.png',
    lang: 'en',
    tag: 'FREE TOOL · EXAM STUDY PLAN CALCULATOR',
    title: 'How many pages a day until exam day?',
    subtitle: 'Set your exam date, total pages or chapters, and review buffer: get a 3-phase plan with Markdown & PDF export.',
    leftTitle: 'EXAM INPUTS',
    leftItems: ['📅 Exam in 21 days', '📚 220 pages · 5 days / week', '🛡 4 final review-only days'],
    midTitle: 'Sustainable pace · 3 study phases',
    midBody: 'Phase 1: Active reading (140 pp.) · Phase 2: Feynman & FSRS (80 pp.) · Phase 3: Review-only buffer (4d).',
    midChip: '20 pp./day · ~1h 20m/day · No signup needed',
    rightTitle: 'EXPORT & EXAM MODE',
    rightBody: 'Copy the weekly checklist for Obsidian/Notion or print to PDF.\nWant live tracking on your PDFs? Try Ancora.',
    rightCites: ['📋 Copy Markdown (.md) / Print PDF', '🎯 Try live Exam Mode Sandbox ↗'],
    rightBadge: '✓ 100% free in browser · Zero data sent',
  },
  {
    file: 'anki-converter-it.png',
    lang: 'it',
    tag: 'STRUMENTO GRATUITO · CONVERTITORE ANKI .APKG',
    title: 'Da Markdown e CSV a mazzo Anki .apkg',
    subtitle: 'Incolla appunti Obsidian o CSV Excel (anche con ;) e scarica un pacchetto .apkg o .tsv nel browser.',
    leftTitle: 'FORMATI SUPPORTATI',
    leftItems: ['📝 Markdown (::, Q:/A:, #tag)', '📊 CSV / TSV Excel (, ; Tab)', '🧩 Cloze {{c1::...}} + MathJax'],
    midTitle: 'Anteprima live · Basic & Cloze',
    midBody: 'Algoritmo di Dijkstra :: Complessità O((V + E) log V) con {{c1::Heap Binario}} se w(u,v) ≥ 0.',
    midChip: '100% client-side · Zero upload · Max 2.000 carte',
    rightTitle: 'EXPORT ANKI NATIVO',
    rightBody: 'Genera collection.anki2 (SQLite v11) direttamente nel browser senza login né plugin.',
    rightCites: ['📦 Scarica pacchetto Anki (.apkg)', '📄 Scarica tabella Anki (.tsv)'],
    rightBadge: '✓ Gratuito & privato · Nessun dato inviato',
  },
  {
    file: 'anki-converter-en.png',
    lang: 'en',
    tag: 'FREE TOOL · MARKDOWN & CSV TO ANKI .APKG',
    title: 'Turn Markdown & CSV into Anki .apkg decks',
    subtitle: 'Paste Obsidian notes or Excel CSV/TSV sheets and export a native .apkg package or .tsv right in your browser.',
    leftTitle: 'SUPPORTED INPUTS',
    leftItems: ['📝 Markdown (::, Q:/A:, #tags)', '📊 CSV / TSV Sheets (, ; Tab)', '🧩 Cloze {{c1::...}} + MathJax'],
    midTitle: 'Live Preview · Basic & Cloze',
    midBody: 'Dijkstra complexity :: Runs in O((V + E) log V) with a {{c1::Binary Heap}} when w(u,v) ≥ 0.',
    midChip: '100% client-side · Zero upload · Up to 2,000 cards',
    rightTitle: 'NATIVE ANKI EXPORT',
    rightBody: 'Builds a real collection.anki2 (SQLite v11) archive locally in your browser—no login or add-ons.',
    rightCites: ['📦 Download Anki package (.apkg)', '📄 Download Anki sheet (.tsv)'],
    rightBadge: '✓ Free & private · Zero data leaves device',
  },
];

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHtml(c) {
  const rightLines = c.rightBody.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('');
  return `<!doctype html>
<html lang="${c.lang}">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1200px;
      height: 630px;
      overflow: hidden;
      background: #FAF8F3;
      color: #1E2228;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .canvas {
      width: 1200px;
      height: 630px;
      padding: 32px;
      background: radial-gradient(circle at 90% 10%, #FBEFD4 0%, #FAF8F3 48%);
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .top {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 24px;
    }
    .top-left {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-width: 900px;
    }
    .tag {
      align-self: flex-start;
      background: #FBEFD4;
      color: #6B4A08;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.06em;
      padding: 6px 13px;
      border-radius: 999px;
    }
    h1 {
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 38px;
      line-height: 1.12;
      letter-spacing: -0.02em;
      color: #1E2228;
      font-weight: 700;
    }
    .sub {
      font-size: 17px;
      line-height: 1.4;
      color: #4D5662;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 16px;
      border-radius: 14px;
      border: 1.5px solid #E4DED3;
      background: #FFFFFF;
      flex-shrink: 0;
      white-space: nowrap;
    }
    .brand span {
      font-family: Georgia, serif;
      font-size: 22px;
      font-weight: 700;
      color: #1F3A5F;
      white-space: nowrap;
    }
    .board {
      flex: 1;
      background: #FFFFFF;
      border: 2px solid #DED7CA;
      border-radius: 22px;
      box-shadow: 0 14px 36px rgba(31, 58, 95, 0.08);
      display: grid;
      grid-template-columns: 0.92fr 1.25fr 1.08fr;
      overflow: hidden;
    }
    .col {
      padding: 22px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .col-1 { background: #FFFFFF; border-right: 1.5px solid #E6E0D5; }
    .col-2 { background: #FAF8F3; border-right: 1.5px solid #E6E0D5; }
    .col-3 { background: #FFFFFF; }
    .col-h {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #5B6470;
    }
    .item {
      padding: 12px 13px;
      border-radius: 12px;
      border: 1.5px solid #E4DED3;
      background: #FAF8F3;
      font-size: 14px;
      font-weight: 600;
      color: #1E2228;
      line-height: 1.35;
    }
    .item:first-of-type {
      border-color: #1F3A5F;
      background: #F2EEE5;
    }
    .sheet {
      flex: 1;
      background: #FFFFFF;
      border: 1.5px solid #E4DED3;
      border-radius: 16px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.04);
    }
    .sheet-title {
      font-family: Georgia, serif;
      font-size: 18px;
      font-weight: 700;
      color: #1F3A5F;
    }
    .sheet-body {
      font-family: Georgia, serif;
      font-size: 16px;
      line-height: 1.55;
      color: #1E2228;
      background: #FDF7E7;
      border: 2px dashed #F2B544;
      border-radius: 12px;
      padding: 16px;
    }
    .sheet-chip {
      margin-top: auto;
      align-self: flex-start;
      background: #F2EEE5;
      border: 1px solid #DED7CA;
      border-radius: 9px;
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 600;
      color: #3A424D;
    }
    .right-box {
      background: #F5F2EB;
      border: 1px solid #E4DED3;
      border-radius: 14px;
      padding: 14px 15px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      font-size: 14px;
      line-height: 1.48;
      color: #1E2228;
    }
    .cites {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .cite {
      background: #FAF8F3;
      border: 1.5px solid #C9C1B4;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      font-weight: 700;
      color: #1F3A5F;
    }
    .badge {
      margin-top: auto;
      background: #EAF4EC;
      border: 1.5px solid #BDDAC2;
      color: #1E5631;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="canvas">
    <div class="top">
      <div class="top-left">
        <div class="tag">${escapeHtml(c.tag)}</div>
        <h1>${escapeHtml(c.title)}</h1>
        <p class="sub">${escapeHtml(c.subtitle)}</p>
      </div>
      <div class="brand">
        <svg width="32" height="32" viewBox="0 0 56 56" fill="none">
          <circle cx="28" cy="10" r="5" stroke="#1F3A5F" stroke-width="3.5" />
          <path d="M28 15v26" stroke="#1F3A5F" stroke-width="3.5" stroke-linecap="round" />
          <path d="M19 22h18" stroke="#1F3A5F" stroke-width="3.5" stroke-linecap="round" />
          <path d="M12 31c1 8 8 12 16 12s15-4 16-12" stroke="#1F3A5F" stroke-width="3.5" stroke-linecap="round" />
          <path d="M8 50h40" stroke="#F2B544" stroke-width="6" stroke-linecap="round" />
        </svg>
        <span>Ancora Study</span>
      </div>
    </div>

    <div class="board">
      <div class="col col-1">
        <div class="col-h">${escapeHtml(c.leftTitle)}</div>
        ${c.leftItems.map((item) => `<div class="item">${escapeHtml(item)}</div>`).join('')}
      </div>

      <div class="col col-2">
        <div class="sheet">
          <div class="sheet-title">${escapeHtml(c.midTitle)}</div>
          <div class="sheet-body">${escapeHtml(c.midBody)}</div>
          <div class="sheet-chip">${escapeHtml(c.midChip)}</div>
        </div>
      </div>

      <div class="col col-3">
        <div class="col-h">${escapeHtml(c.rightTitle)}</div>
        <div class="right-box">${rightLines}</div>
        <div class="cites">
          ${c.rightCites.map((ct) => `<div class="cite">${escapeHtml(ct)}</div>`).join('')}
        </div>
        <div class="badge">${escapeHtml(c.rightBadge)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

const browser = await chromium.launch({
  channel: process.env.CI ? undefined : 'chrome',
});
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
  });
  for (const card of CARDS) {
    await page.setContent(buildHtml(card), { waitUntil: 'load' });
    const outPath = resolve(outDir, card.file);
    await page.screenshot({ path: outPath, type: 'png' });
    console.log(`[guides-visuals] Generata guides/${card.file} (1200x630)`);
  }
} finally {
  await browser.close();
}
