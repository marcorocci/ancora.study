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
      '/cookie-policy': '/cookie-policy.html',
      '/terms': '/terms.html',
      '/alternativa-notebooklm': '/alternativa-notebooklm.html',
      '/alternativa-notebooklm/': '/alternativa-notebooklm.html',
      '/studiare-pdf-universitari': '/studiare-pdf-universitari.html',
      '/studiare-pdf-universitari/': '/studiare-pdf-universitari.html',
      '/flashcard-fsrs-da-pdf': '/flashcard-fsrs-da-pdf.html',
      '/flashcard-fsrs-da-pdf/': '/flashcard-fsrs-da-pdf.html',
      '/en': '/en/index.html',
      '/en/': '/en/index.html',
      '/en/privacy': '/en/privacy.html',
      '/en/cookie-policy': '/en/cookie-policy.html',
      '/en/terms': '/en/terms.html',
      '/en/notebooklm-alternative': '/en/notebooklm-alternative.html',
      '/en/notebooklm-alternative/': '/en/notebooklm-alternative.html',
      '/en/study-pdf-textbooks': '/en/study-pdf-textbooks.html',
      '/en/study-pdf-textbooks/': '/en/study-pdf-textbooks.html',
      '/en/pdf-to-fsrs-flashcards': '/en/pdf-to-fsrs-flashcards.html',
      '/en/pdf-to-fsrs-flashcards/': '/en/pdf-to-fsrs-flashcards.html',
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
        guideNotebooklm: resolve(__dirname, 'alternativa-notebooklm.html'),
        enGuideNotebooklm: resolve(__dirname, 'en/notebooklm-alternative.html'),
        guidePdf: resolve(__dirname, 'studiare-pdf-universitari.html'),
        enGuidePdf: resolve(__dirname, 'en/study-pdf-textbooks.html'),
        guideFsrs: resolve(__dirname, 'flashcard-fsrs-da-pdf.html'),
        enGuideFsrs: resolve(__dirname, 'en/pdf-to-fsrs-flashcards.html'),
      },
    },
  },
});
