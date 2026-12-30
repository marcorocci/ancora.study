import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Middleware per dev/preview locale così gli URL puliti (/privacy, /cookie-policy,
 * /terms, /en, /en/privacy, ecc.) funzionano identicamente a Nginx in produzione.
 */
function cleanStaticRoutesPlugin(): Plugin {
  const rewriteCleanUrl = (url: string | undefined): string | undefined => {
    if (!url) return url;
    const [pathname, query] = url.split('?');
    if (!pathname) return url;
    const map: Record<string, string> = {
      '/privacy': '/privacy.html',
      '/privacy/': '/privacy.html',
      '/cookie-policy': '/cookie-policy.html',
      '/cookie-policy/': '/cookie-policy.html',
      '/terms': '/terms.html',
      '/terms/': '/terms.html',
      '/refund': '/refund.html',
      '/refund/': '/refund.html',
      '/alternativa-notebooklm': '/alternativa-notebooklm.html',
      '/alternativa-notebooklm/': '/alternativa-notebooklm.html',
      '/studiare-pdf-universitari': '/studiare-pdf-universitari.html',
      '/studiare-pdf-universitari/': '/studiare-pdf-universitari.html',
      '/flashcard-fsrs-da-pdf': '/flashcard-fsrs-da-pdf.html',
      '/flashcard-fsrs-da-pdf/': '/flashcard-fsrs-da-pdf.html',
      '/metodo-feynman-e-modalita-esame': '/metodo-feynman-e-modalita-esame.html',
      '/metodo-feynman-e-modalita-esame/': '/metodo-feynman-e-modalita-esame.html',
      '/ocr-pdf-scansionati-e-anki': '/ocr-pdf-scansionati-e-anki.html',
      '/ocr-pdf-scansionati-e-anki/': '/ocr-pdf-scansionati-e-anki.html',
      '/studiare-playlist-youtube': '/studiare-playlist-youtube.html',
      '/studiare-playlist-youtube/': '/studiare-playlist-youtube.html',
      '/calcolatore-piano-esame': '/calcolatore-piano-esame.html',
      '/calcolatore-piano-esame/': '/calcolatore-piano-esame.html',
      '/convertitore-anki-apkg': '/convertitore-anki-apkg.html',
      '/convertitore-anki-apkg/': '/convertitore-anki-apkg.html',
      '/en': '/en/index.html',
      '/en/': '/en/index.html',
      '/en/privacy': '/en/privacy.html',
      '/en/privacy/': '/en/privacy.html',
      '/en/cookie-policy': '/en/cookie-policy.html',
      '/en/cookie-policy/': '/en/cookie-policy.html',
      '/en/terms': '/en/terms.html',
      '/en/terms/': '/en/terms.html',
      '/en/refund': '/en/refund.html',
      '/en/refund/': '/en/refund.html',
      '/en/notebooklm-alternative': '/en/notebooklm-alternative.html',
      '/en/notebooklm-alternative/': '/en/notebooklm-alternative.html',
      '/en/study-pdf-textbooks': '/en/study-pdf-textbooks.html',
      '/en/study-pdf-textbooks/': '/en/study-pdf-textbooks.html',
      '/en/pdf-to-fsrs-flashcards': '/en/pdf-to-fsrs-flashcards.html',
      '/en/pdf-to-fsrs-flashcards/': '/en/pdf-to-fsrs-flashcards.html',
      '/en/feynman-technique-exam-mode': '/en/feynman-technique-exam-mode.html',
      '/en/feynman-technique-exam-mode/': '/en/feynman-technique-exam-mode.html',
      '/en/ocr-scanned-pdf-anki-offline': '/en/ocr-scanned-pdf-anki-offline.html',
      '/en/ocr-scanned-pdf-anki-offline/': '/en/ocr-scanned-pdf-anki-offline.html',
      '/en/study-youtube-playlists': '/en/study-youtube-playlists.html',
      '/en/study-youtube-playlists/': '/en/study-youtube-playlists.html',
      '/en/exam-study-plan-calculator': '/en/exam-study-plan-calculator.html',
      '/en/exam-study-plan-calculator/': '/en/exam-study-plan-calculator.html',
      '/en/markdown-csv-to-anki-apkg': '/en/markdown-csv-to-anki-apkg.html',
      '/en/markdown-csv-to-anki-apkg/': '/en/markdown-csv-to-anki-apkg.html',
    };
    const mapped = map[pathname];
    if (!mapped) return url;
    return query ? `${mapped}?${query}` : mapped;
  };

  return {
    name: 'ancora-clean-static-routes',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        req.url = rewriteCleanUrl(req.url);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        req.url = rewriteCleanUrl(req.url);
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [cleanStaticRoutesPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4174,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        en: resolve(__dirname, 'en/index.html'),
        privacy: resolve(__dirname, 'privacy.html'),
        enPrivacy: resolve(__dirname, 'en/privacy.html'),
        cookies: resolve(__dirname, 'cookie-policy.html'),
        enCookies: resolve(__dirname, 'en/cookie-policy.html'),
        terms: resolve(__dirname, 'terms.html'),
        enTerms: resolve(__dirname, 'en/terms.html'),
        refund: resolve(__dirname, 'refund.html'),
        enRefund: resolve(__dirname, 'en/refund.html'),
        guideNotebooklm: resolve(__dirname, 'alternativa-notebooklm.html'),
        enGuideNotebooklm: resolve(__dirname, 'en/notebooklm-alternative.html'),
        guidePdf: resolve(__dirname, 'studiare-pdf-universitari.html'),
        enGuidePdf: resolve(__dirname, 'en/study-pdf-textbooks.html'),
        guideFsrs: resolve(__dirname, 'flashcard-fsrs-da-pdf.html'),
        enGuideFsrs: resolve(__dirname, 'en/pdf-to-fsrs-flashcards.html'),
        guideExamFeynman: resolve(__dirname, 'metodo-feynman-e-modalita-esame.html'),
        enGuideExamFeynman: resolve(__dirname, 'en/feynman-technique-exam-mode.html'),
        guideOcrAnkiOffline: resolve(__dirname, 'ocr-pdf-scansionati-e-anki.html'),
        enGuideOcrAnkiOffline: resolve(__dirname, 'en/ocr-scanned-pdf-anki-offline.html'),
        guideYoutubePlaylists: resolve(__dirname, 'studiare-playlist-youtube.html'),
        enGuideYoutubePlaylists: resolve(__dirname, 'en/study-youtube-playlists.html'),
        toolExamCalculator: resolve(__dirname, 'calcolatore-piano-esame.html'),
        enToolExamCalculator: resolve(__dirname, 'en/exam-study-plan-calculator.html'),
        toolAnkiConverter: resolve(__dirname, 'convertitore-anki-apkg.html'),
        enToolAnkiConverter: resolve(__dirname, 'en/markdown-csv-to-anki-apkg.html'),
      },
    },
  },
});
