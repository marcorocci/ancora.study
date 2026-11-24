import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(__dirname, '../public');

const VARIANTS = [
  {
    file: 'og-cover.png',
    lang: 'it',
    eyebrow: 'GRATIS · SERVER IN UE · ZERO LOCK-IN',
    headline1: 'Studia PDF, EPUB',
    headline2: 'e videolezioni.',
    sub: 'Workspace a 3 colonne con Tutor AI citato alla pagina, ritaglio formule matematiche e ripasso scientifico FSRS.',
    badge: 'ancora.study',
    colLeftTitle: 'SORGENTI (3)',
    colLeft1: '✓ Manuale Algoritmi',
    colLeft2: '✓ Slide Corso Grafi',
    colLeft3: '✓ Lezione YouTube',
    colMidHeading: '24.3 Algoritmo di Dijkstra',
    colMidLine1: 'Estrae il vertice u con stima minima d[u] tramite coda di priorità:',
    colMidFormula: 'd[v] ← d[u] + w(u, v)',
    colMidNote: 'Nota: richiede archi con peso w(u,v) ≥ 0 per mantenere l’invariante golosa.',
    colMidFooter: 'Pag. 658 di 1312 · 4 colori',
    colRightPill: 'Contesto: Manuale + Slide',
    colRightBody: 'Per la prova scritta usa Heap Binario: complessità O((V + E) log V).',
    colRightCite: 'Slide Grafi · p. 14 ↗',
    colRightFsrs: 'FSRS · Prossimo ripasso 6g',
  },
  {
    file: 'og-cover-en.png',
    lang: 'en',
    eyebrow: 'FREE · EU-HOSTED · ZERO LOCK-IN',
    headline1: 'Study PDFs, EPUBs',
    headline2: '& video lectures.',
    sub: '3-column study workspace with page-cited AI Tutor, visual math snipping, and offline FSRS flashcards.',
    badge: 'ancora.study/en',
    colLeftTitle: 'SOURCES (3)',
    colLeft1: '✓ Algorithms Textbook',
    colLeft2: '✓ Graph Course Slides',
    colLeft3: '✓ YouTube Lecture',
    colMidHeading: '24.3 Dijkstra’s Algorithm',
    colMidLine1: 'Extracts vertex u with minimum estimate d[u] via a priority queue:',
    colMidFormula: 'd[v] ← d[u] + w(u, v)',
    colMidNote: 'Note: requires non-negative edge weights w(u,v) ≥ 0 for the greedy invariant.',
    colMidFooter: 'Page 658 of 1312 · 4 colors',
    colRightPill: 'Scope: Textbook + Slides',
    colRightBody: 'For written exams use Binary Heap: total time O((V + E) log V).',
    colRightCite: 'Course Slides · p. 14 ↗',
    colRightFsrs: 'FSRS · Next review in 6d',
  },
];

function buildCardHtml(v) {
  return `<!doctype html>
<html lang="${v.lang}">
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
    .frame {
      width: 1200px;
      height: 630px;
      padding: 36px;
      background: radial-gradient(circle at 88% 14%, #FBEFD4 0%, #FAF8F3 46%);
    }
    .card {
      width: 100%;
      height: 100%;
      background: #FFFFFF;
      border: 2px solid #E4DED3;
      border-radius: 28px;
      box-shadow: 0 18px 42px rgba(31, 58, 95, 0.08);
      padding: 46px 48px;
      display: grid;
      grid-template-columns: 1.06fr 0.94fr;
      gap: 36px;
      align-items: center;
    }
    .left {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .wordmark {
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 38px;
      font-weight: 700;
      color: #1F3A5F;
      letter-spacing: -0.02em;
    }
    .eyebrow {
      align-self: flex-start;
      background: #FBEFD4;
      color: #6B4A08;
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.06em;
      padding: 7px 14px;
      border-radius: 999px;
    }
    h1 {
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 52px;
      line-height: 1.1;
      letter-spacing: -0.02em;
      color: #1E2228;
      font-weight: 700;
    }
    h1 span {
      display: block;
      color: #1F3A5F;
      margin-top: 4px;
    }
    .sub {
      font-size: 20px;
      line-height: 1.48;
      color: #4D5662;
    }
    .footer-pill {
      margin-top: 4px;
      display: inline-flex;
      align-items: center;
      gap: 10px;
      align-self: flex-start;
      background: #1F3A5F;
      color: #FFFFFF;
      font-size: 17px;
      font-weight: 600;
      padding: 11px 22px;
      border-radius: 12px;
    }
    .workspace {
      background: #FAF8F3;
      border: 1.5px solid #D9D1C3;
      border-radius: 20px;
      overflow: hidden;
      box-shadow: 0 10px 28px rgba(30, 34, 40, 0.08);
      display: flex;
      flex-direction: column;
      height: 446px;
    }
    .ws-bar {
      height: 42px;
      padding: 0 14px;
      background: #F2EEE5;
      border-bottom: 1px solid #E4DED3;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 600;
      color: #3A424D;
    }
    .ws-dots { display: flex; gap: 6px; align-items: center; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #D0C7B8; }
    .dot.green { background: #7CC47F; }
    .ws-pills { display: flex; gap: 6px; }
    .ws-chip {
      padding: 3px 8px;
      border-radius: 6px;
      background: #FFFFFF;
      border: 1px solid #DDD6C9;
      font-size: 11px;
      color: #1E2228;
    }
    .ws-chip.ink {
      background: #1F3A5F;
      border-color: #1F3A5F;
      color: #FFFFFF;
    }
    .ws-grid {
      flex: 1;
      display: grid;
      grid-template-columns: 0.92fr 1.32fr 1.08fr;
    }
    .col {
      padding: 14px 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .col-left {
      background: #FFFFFF;
      border-right: 1px solid #E4DED3;
    }
    .col-mid {
      background: #FAF8F3;
      border-right: 1px solid #E4DED3;
    }
    .col-right {
      background: #FFFFFF;
    }
    .col-title {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #6B7280;
    }
    .src-item {
      padding: 8px 9px;
      border-radius: 10px;
      border: 1px solid #E4DED3;
      background: #FFFFFF;
      font-size: 11px;
      font-weight: 600;
      color: #1E2228;
      line-height: 1.3;
    }
    .src-item.active {
      border-color: #1F3A5F;
      background: #F2EEE5;
    }
    .page-sheet {
      background: #FFFFFF;
      border: 1px solid #E4DED3;
      border-radius: 12px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.04);
      flex: 1;
    }
    .page-h {
      font-family: Georgia, serif;
      font-size: 13px;
      font-weight: 700;
      color: #1E2228;
    }
    .page-p {
      font-family: Georgia, serif;
      font-size: 11.5px;
      line-height: 1.5;
      color: #2B313B;
    }
    .hl {
      background: #FCE89C;
      padding: 1px 3px;
      border-radius: 3px;
    }
    .formula-box {
      border: 2px dashed #F2B544;
      background: #FDF7E7;
      border-radius: 9px;
      padding: 9px 10px;
      font-family: Consolas, monospace;
      font-size: 12px;
      font-weight: 700;
      color: #1F3A5F;
    }
    .page-note {
      font-size: 11px;
      line-height: 1.45;
      color: #4D5662;
      background: #F5F2EB;
      border-left: 3px solid #1F3A5F;
      border-radius: 6px;
      padding: 8px 9px;
    }
    .page-footer {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px solid #ECE7DC;
      font-size: 10px;
      font-weight: 600;
      color: #6B7280;
    }
    .scope-pill {
      background: #FBEFD4;
      color: #6B4A08;
      font-size: 10.5px;
      font-weight: 700;
      padding: 6px 8px;
      border-radius: 8px;
      line-height: 1.3;
    }
    .tutor-msg {
      font-size: 11.5px;
      line-height: 1.48;
      color: #1E2228;
      background: #F5F2EB;
      padding: 10px;
      border-radius: 10px;
    }
    .cite-btn {
      background: #FAF8F3;
      border: 1.5px solid #C9C1B4;
      border-radius: 8px;
      padding: 7px 9px;
      font-size: 10.5px;
      font-weight: 700;
      color: #1F3A5F;
      white-space: nowrap;
    }
    .fsrs-box {
      margin-top: auto;
      background: #EAF4EC;
      border: 1px solid #BDDAC2;
      color: #1E5631;
      border-radius: 8px;
      padding: 7px 9px;
      font-size: 10.5px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="frame">
    <div class="card">
      <div class="left">
        <div class="brand">
          <svg width="48" height="48" viewBox="0 0 56 56" fill="none">
            <circle cx="28" cy="10" r="5" stroke="#1F3A5F" stroke-width="3.5" />
            <path d="M28 15v26" stroke="#1F3A5F" stroke-width="3.5" stroke-linecap="round" />
            <path d="M19 22h18" stroke="#1F3A5F" stroke-width="3.5" stroke-linecap="round" />
            <path d="M12 31c1 8 8 12 16 12s15-4 16-12" stroke="#1F3A5F" stroke-width="3.5" stroke-linecap="round" />
            <path d="M8 50h40" stroke="#F2B544" stroke-width="6" stroke-linecap="round" />
          </svg>
          <span class="wordmark">ancora</span>
        </div>
        <div class="eyebrow">${v.eyebrow}</div>
        <h1>${v.headline1}<span>${v.headline2}</span></h1>
        <p class="sub">${v.sub}</p>
        <div class="footer-pill">${v.badge} →</div>
      </div>

      <div class="workspace">
        <div class="ws-bar">
          <div class="ws-dots">
            <span class="dot green"></span>
            <span>ancora</span>
          </div>
          <div class="ws-pills">
            <span class="ws-chip">100%</span>
            <span class="ws-chip">Aa</span>
            <span class="ws-chip ink">AI</span>
          </div>
        </div>
        <div class="ws-grid">
          <div class="col col-left">
            <div class="col-title">${v.colLeftTitle}</div>
            <div class="src-item active">${v.colLeft1}</div>
            <div class="src-item">${v.colLeft2}</div>
            <div class="src-item">${v.colLeft3}</div>
          </div>
          <div class="col col-mid">
            <div class="page-sheet">
              <div class="page-h">${v.colMidHeading}</div>
              <p class="page-p"><span class="hl">${v.colMidLine1}</span></p>
              <div class="formula-box">${v.colMidFormula}</div>
              <div class="page-note">${v.colMidNote}</div>
              <div class="page-footer">${v.colMidFooter}</div>
            </div>
          </div>
          <div class="col col-right">
            <div class="scope-pill">${v.colRightPill}</div>
            <div class="tutor-msg">${v.colRightBody}</div>
            <div class="cite-btn">${v.colRightCite}</div>
            <div class="fsrs-box">✓ ${v.colRightFsrs}</div>
          </div>
        </div>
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

  for (const variant of VARIANTS) {
    await page.setContent(buildCardHtml(variant), { waitUntil: 'load' });
    const outPath = resolve(publicDir, variant.file);
    await page.screenshot({ path: outPath, type: 'png' });
    console.log(`[og] Generata ${variant.file} (1200x630)`);
  }
} finally {
  await browser.close();
}
