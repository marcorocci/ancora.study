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
      '/en': '/en/index.html',
      '/en/': '/en/index.html',
      '/en/privacy': '/en/privacy.html',
      '/en/cookie-policy': '/en/cookie-policy.html',
      '/en/terms': '/en/terms.html',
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
      },
    },
  },
});
