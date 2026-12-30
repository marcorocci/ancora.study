import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUIDES_COPY } from '../src/i18n/guidesCopy.mjs';
import { LANDING_COPY } from '../src/i18n/landingCopy.mjs';
import { LEGAL_COPY } from '../src/i18n/legalCopy.mjs';
import { TOOLS_COPY } from '../src/i18n/toolsCopy.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const defaultAppUrl = (process.env.VITE_APP_URL || 'https://app.ancora.study').replace(/\/+$/, '');

// Soglie SEO compatibili con Bing Webmaster Tools e Google Search (niente troncamenti né warning)
const SEO_TITLE_MIN = 30;
const SEO_TITLE_MAX = 60;
const SEO_DESCRIPTION_MIN = 110;
const SEO_DESCRIPTION_MAX = 155;

function assertSeoMetaBounds({ canonical, title, description }) {
  const titleLen = title.trim().length;
  const descLen = description.trim().length;
  if (titleLen < SEO_TITLE_MIN || titleLen > SEO_TITLE_MAX) {
    throw new Error(
      `SEO <title> fuori soglia su ${canonical}: ${titleLen} caratteri (attesi ${SEO_TITLE_MIN}-${SEO_TITLE_MAX}) -> "${title}"`
    );
  }
  if (descLen < SEO_DESCRIPTION_MIN || descLen > SEO_DESCRIPTION_MAX) {
    throw new Error(
      `SEO <meta description> fuori soglia su ${canonical}: ${descLen} caratteri (attesi ${SEO_DESCRIPTION_MIN}-${SEO_DESCRIPTION_MAX}) -> "${description}"`
    );
  }
}

const ORGANIZATION_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Ancora Study',
  alternateName: 'Ancora',
  url: 'https://ancora.study/',
  logo: 'https://ancora.study/logo.svg',
  email: 'info@ancora.study',
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'Via Nizza 78',
    addressLocality: 'Roma',
    postalCode: '00198',
    addressCountry: 'IT',
  },
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer support',
    email: 'info@ancora.study',
    availableLanguage: ['Italian', 'English'],
  },
  founder: {
    '@type': 'Person',
    name: 'Marco Rocci',
    url: 'https://github.com/marcorocci',
  },
  sameAs: [
    'https://github.com/marcorocci/ancora.study',
    'https://www.youtube.com/@ancora_study',
  ],
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/<\//g, '\\u003c/')
    .replace(/<!--/g, '\\u003c!--')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderLogoSvg(size = 28) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 56 56" fill="none" aria-hidden="true">
    <circle cx="28" cy="10" r="5" stroke="var(--color-ink)" stroke-width="3.5" />
    <path d="M28 15v26" stroke="var(--color-ink)" stroke-width="3.5" stroke-linecap="round" />
    <path d="M19 22h18" stroke="var(--color-ink)" stroke-width="3.5" stroke-linecap="round" />
    <path d="M12 31c1 8 8 12 16 12s15-4 16-12" stroke="var(--color-ink)" stroke-width="3.5" stroke-linecap="round" />
    <path d="M8 50h40" stroke="var(--color-amber)" stroke-width="6" stroke-linecap="round" />
  </svg>`;
}

function renderHead({
  lang,
  title,
  description,
  canonical,
  itHref,
  enHref,
  ogType = 'website',
  ogLocale,
  ogLocaleAlternate,
  ogImage,
  ogImageAlt,
  publishedTime = null,
  modifiedTime = null,
  jsonLd = null,
  extraScripts = [],
}) {
  assertSeoMetaBounds({ canonical, title, description });
  const themeBootScript = `(function(){try{var t=localStorage.getItem('ancora_landing_theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark');}}catch(e){}})();`;
  const articleMeta = [
    publishedTime ? `  <meta property="article:published_time" content="${publishedTime}" />` : '',
    modifiedTime ? `  <meta property="article:modified_time" content="${modifiedTime}" />` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const extraScriptTags = extraScripts
    .map((src) => `\n  <script type="module" src="${src}"></script>`)
    .join('');
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${canonical}" />
  <link rel="alternate" hreflang="it" href="https://ancora.study${itHref}" />
  <link rel="alternate" hreflang="en" href="https://ancora.study${enHref}" />
  <link rel="alternate" hreflang="x-default" href="https://ancora.study${enHref}" />
  <link rel="icon" type="image/svg+xml" href="/logo.svg" />
  <meta name="theme-color" content="#FAF8F3" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#121417" media="(prefers-color-scheme: dark)" />
  <meta property="og:type" content="${ogType}" />
  <meta property="og:site_name" content="Ancora Study" />
  <meta property="og:locale" content="${ogLocale}" />
  <meta property="og:locale:alternate" content="${ogLocaleAlternate}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:image" content="${ogImage}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${escapeHtml(ogImageAlt)}" />
${articleMeta ? `${articleMeta}\n` : ''}  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${ogImage}" />
  <meta name="twitter:image:alt" content="${escapeHtml(ogImageAlt)}" />
  <script>${themeBootScript}</script>
  ${jsonLd ? `<script type="application/ld+json">${serializeJsonForScript(jsonLd)}</script>` : ''}
  <script type="module" src="/src/main.ts"></script>${extraScriptTags}
</head>`;
}

function renderNavbar(c, localeSwitchHref, isHome = true) {
  const prefix = isHome ? '' : c.paths.home;
  const targetLocale = c.lang === 'it' ? 'en' : 'it';
  return `
  <a href="#main-content" data-inline-link="true" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:min-h-touch focus:px-4 focus:py-2.5 focus:rounded-lg focus:bg-[#1F3A5F] focus:text-white">
    ${escapeHtml(c.nav.skipToContent)}
  </a>
  <header class="sticky top-0 z-30 border-b border-border bg-paper">
    <div class="max-w-6xl mx-auto px-4 sidebar:px-6 min-h-[64px] flex items-center justify-between gap-2 sidebar:gap-3">
      <a href="${c.paths.home}" class="min-h-touch min-w-touch px-1 inline-flex items-center gap-1.5 sidebar:gap-2.5 no-underline" aria-label="Ancora Study — Home">
        ${renderLogoSvg(24)}
        <span class="font-reading text-[15px] sidebar:text-2xl font-semibold text-ink tracking-tight whitespace-nowrap">Ancora Study</span>
      </a>

      <nav aria-label="${escapeHtml(c.nav.ariaLabel)}" class="hidden desktop:flex items-center gap-1">
        <a href="${prefix}#differenza" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline transition-colors">${escapeHtml(c.nav.difference)}</a>
        <a href="${prefix}#workspace-demo" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline transition-colors">${escapeHtml(c.nav.projects)}</a>
        <a href="${prefix}#flusso" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline transition-colors">${escapeHtml(c.nav.workflow)}</a>
        <a href="${prefix}#prezzi" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline transition-colors">${escapeHtml(c.nav.pricing)}</a>
        <a href="${prefix}#guide" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline transition-colors">${escapeHtml(c.nav.guides)}</a>
        <a href="${prefix}#faq" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline transition-colors">${escapeHtml(c.nav.faq)}</a>
      </nav>

      <div class="flex items-center gap-1 sidebar:gap-1.5">
        <a
          href="${localeSwitchHref}"
          data-testid="locale-switch"
          data-locale-switch-target="${targetLocale}"
          title="${escapeHtml(c.localeSwitchTitle)}"
          aria-label="${escapeHtml(c.localeSwitchLabel)} — ${escapeHtml(c.localeSwitchTitle)}"
          class="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-lg border border-border bg-surface text-xs font-semibold text-text hover:bg-surface-muted no-underline transition-colors"
        >${escapeHtml(c.localeSwitchLabel)}</a>

        <button
          type="button"
          data-testid="theme-toggle"
          aria-label="${escapeHtml(c.nav.themeToggleAria)}"
          title="${escapeHtml(c.nav.themeToggleAria)}"
          class="min-h-touch min-w-touch inline-flex items-center justify-center rounded-lg border border-border bg-surface text-text hover:bg-surface-muted cursor-pointer transition-colors"
        >
          <svg class="w-4 h-4 block dark:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
          </svg>
          <svg class="w-4 h-4 hidden dark:block" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>
          </svg>
        </button>

        <a
          href="${defaultAppUrl}/login"
          data-app-path="/login"
          data-testid="nav-signin-cta"
          class="hidden sidebar:inline-flex min-h-touch px-3.5 items-center justify-center rounded-lg border border-border-strong bg-surface text-sm font-semibold text-text hover:bg-surface-muted no-underline transition-colors"
        >${escapeHtml(c.nav.signIn)}</a>

        <a
          href="${defaultAppUrl}/register"
          data-app-path="/register"
          data-testid="nav-register-cta"
          class="min-h-touch px-3 sidebar:px-4 inline-flex items-center justify-center rounded-lg bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold no-underline transition-colors"
        >${escapeHtml(c.nav.startFree)}</a>

        <button
          type="button"
          data-testid="mobile-menu-toggle"
          aria-expanded="false"
          aria-controls="mobile-nav-drawer"
          aria-label="${escapeHtml(c.nav.mobileMenuAria)}"
          class="desktop:hidden min-h-touch min-w-touch inline-flex items-center justify-center rounded-lg border border-border bg-surface text-text cursor-pointer"
        >
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
    </div>

    <div id="mobile-nav-drawer" hidden class="desktop:hidden border-t border-border bg-surface px-4 py-3">
      <div class="flex flex-col gap-1">
        <a href="${prefix}#differenza" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline">${escapeHtml(c.nav.difference)}</a>
        <a href="${prefix}#workspace-demo" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline">${escapeHtml(c.nav.projects)}</a>
        <a href="${prefix}#flusso" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline">${escapeHtml(c.nav.workflow)}</a>
        <a href="${prefix}#prezzi" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline">${escapeHtml(c.nav.pricing)}</a>
        <a href="${prefix}#guide" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline">${escapeHtml(c.nav.guides)}</a>
        <a href="${prefix}#faq" class="min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-medium text-text hover:bg-surface-muted no-underline">${escapeHtml(c.nav.faq)}</a>
        <a href="${defaultAppUrl}/login" data-app-path="/login" class="sidebar:hidden min-h-touch px-3 inline-flex items-center rounded-lg text-sm font-semibold text-ink hover:bg-surface-muted no-underline">${escapeHtml(c.nav.signIn)} →</a>
      </div>
    </div>
  </header>

  <aside
    id="locale-suggestion-bar"
    data-testid="locale-suggestion-bar"
    data-nosnippet
    lang="${targetLocale}"
    aria-label="${escapeHtml(c.localeSuggestion.regionAria)}"
    hidden
    class="border-b border-border bg-surface text-text"
  >
    <div class="max-w-6xl mx-auto px-4 sidebar:px-6 py-1 flex items-center justify-between gap-2">
      <span class="hidden sidebar:inline text-sm font-medium text-text">${escapeHtml(c.localeSuggestion.message)}</span>
      <span class="sidebar:hidden text-xs font-medium text-text">${escapeHtml(c.localeSuggestion.mobileMessage)}</span>
      <div class="flex items-center gap-1.5 shrink-0">
        <a
          href="${localeSwitchHref}"
          data-testid="locale-suggestion-switch"
          data-locale-switch-target="${targetLocale}"
          class="min-h-touch px-3 sidebar:px-3.5 inline-flex items-center justify-center gap-1 rounded-lg bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-xs sidebar:text-sm font-semibold no-underline whitespace-nowrap transition-colors"
        >${escapeHtml(c.localeSuggestion.switchLabel)} <span aria-hidden="true">→</span></a>
        <button
          type="button"
          id="locale-suggestion-dismiss"
          data-testid="locale-suggestion-dismiss"
          aria-label="${escapeHtml(c.localeSuggestion.dismissAria)}"
          title="${escapeHtml(c.localeSuggestion.dismissAria)}"
          class="min-h-touch min-w-touch shrink-0 inline-flex items-center justify-center rounded-lg border border-border bg-paper hover:bg-surface-muted text-text cursor-pointer font-semibold"
        >✕</button>
      </div>
    </div>
  </aside>`;
}

function renderInteractiveShowcase(c) {
  const s = c.showcase;
  const defaultExamChapter = s.examChapters[1] ?? s.examChapters[0];
  const examToneClasses = (tone) => {
    if (tone === 'strong') {
      return 'bg-surface border border-border text-success';
    }
    if (tone === 'low') {
      return 'bg-surface border border-danger-border text-danger';
    }
    return 'bg-amber-tint text-amber-text';
  };
  return `
  <section id="workspace-demo" aria-label="${escapeHtml(s.sectionAria)}" class="max-w-6xl mx-auto px-4 sidebar:px-6 pb-16 sidebar:pb-24">
    <!-- Tablist interattiva a 6 modalità (target >= 44x44 px) -->
    <div role="tablist" aria-label="${escapeHtml(s.tabsAria)}" class="grid grid-cols-1 sidebar:grid-cols-2 desktop:grid-cols-3 gap-2 mb-4">
      <button
        type="button"
        role="tab"
        id="demo-tab-projects"
        data-demo-tab="projects"
        data-testid="demo-tab-projects"
        aria-selected="true"
        aria-controls="demo-panel-projects"
        class="min-h-touch px-4 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer bg-[#1F3A5F] text-white border-[#1F3A5F] dark:bg-[#8FB3E0] dark:text-[#121417] dark:border-[#8FB3E0]"
      >${escapeHtml(s.tabs.projects)}</button>

      <button
        type="button"
        role="tab"
        id="demo-tab-snip"
        data-demo-tab="snip"
        data-testid="demo-tab-snip"
        aria-selected="false"
        aria-controls="demo-panel-snip"
        tabindex="-1"
        class="min-h-touch px-4 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer bg-surface text-text border-border hover:bg-surface-muted"
      >${escapeHtml(s.tabs.snip)}</button>

      <button
        type="button"
        role="tab"
        id="demo-tab-studio"
        data-demo-tab="studio"
        data-testid="demo-tab-studio"
        aria-selected="false"
        aria-controls="demo-panel-studio"
        tabindex="-1"
        class="min-h-touch px-4 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer bg-surface text-text border-border hover:bg-surface-muted"
      >${escapeHtml(s.tabs.studio)}</button>

      <button
        type="button"
        role="tab"
        id="demo-tab-fsrs"
        data-demo-tab="fsrs"
        data-testid="demo-tab-fsrs"
        aria-selected="false"
        aria-controls="demo-panel-fsrs"
        tabindex="-1"
        class="min-h-touch px-4 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer bg-surface text-text border-border hover:bg-surface-muted"
      >${escapeHtml(s.tabs.fsrs)}</button>

      <button
        type="button"
        role="tab"
        id="demo-tab-feynman"
        data-demo-tab="feynman"
        data-testid="demo-tab-feynman"
        aria-selected="false"
        aria-controls="demo-panel-feynman"
        tabindex="-1"
        class="min-h-touch px-4 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer bg-surface text-text border-border hover:bg-surface-muted"
      >${escapeHtml(s.tabs.feynman)}</button>

      <button
        type="button"
        role="tab"
        id="demo-tab-exam"
        data-demo-tab="exam"
        data-testid="demo-tab-exam"
        aria-selected="false"
        aria-controls="demo-panel-exam"
        tabindex="-1"
        class="min-h-touch px-4 py-2.5 rounded-xl border text-left text-sm font-semibold cursor-pointer bg-surface text-text border-border hover:bg-surface-muted"
      >${escapeHtml(s.tabs.exam)}</button>
    </div>

    <!-- Cornice realistica del Workspace a 3 colonne -->
    <div class="rounded-2xl border border-border-strong bg-surface shadow-floating overflow-hidden">
      <!-- Barra superiore del Progetto (fedele al vero ReaderPage) -->
      <div class="min-h-[56px] px-4 py-2 bg-surface-muted border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-3.5 h-3.5 rounded-full bg-[#7CC47F] ring-2 ring-black/10 shrink-0" aria-hidden="true"></span>
          <div class="min-w-0 flex flex-col gap-[2px]">
            <div class="text-sm font-semibold text-text truncate flex items-center gap-1.5">
              <span>${escapeHtml(s.projectHeaderTitle)}</span>
              <span class="text-xs text-text-muted" aria-hidden="true">✎</span>
            </div>
            <div id="demo-header-subtitle" class="text-xs text-text-muted truncate" data-sub-cormen="${escapeHtml(s.projectSubCormen)}" data-sub-slides="${escapeHtml(s.projectSubSlides)}">
              ${escapeHtml(s.projectSubCormen)}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-2 text-xs font-medium text-text-muted">
          <span class="px-2.5 py-1 rounded-md border border-border bg-surface text-text">100%</span>
          <span class="px-2.5 py-1 rounded-md border border-border bg-surface text-text">✂️</span>
          <span class="px-2.5 py-1 rounded-md border border-border bg-surface text-text">Aa</span>
          <span class="px-2.5 py-1 rounded-md bg-[#1F3A5F] text-white dark:bg-[#8FB3E0] dark:text-[#121417] font-semibold">✨ AI</span>
        </div>
      </div>

      <!-- PANNELLO 1: PROGETTI MULTI-SORGENTE -->
      <div id="demo-panel-projects" role="tabpanel" aria-labelledby="demo-tab-projects" data-demo-panel="projects" class="grid grid-cols-1 desktop:grid-cols-12">
        <!-- Colonna 1: Sorgenti (3) -->
        <div class="desktop:col-span-3 border-b desktop:border-b-0 desktop:border-r border-border p-4 bg-surface flex flex-col gap-2.5">
          <div class="text-xs font-semibold uppercase tracking-wider text-text-muted">${escapeHtml(s.sourcesHeader)}</div>

          <button
            type="button"
            data-demo-source="cormen"
            data-testid="demo-source-cormen"
            class="min-h-touch p-2.5 rounded-xl border border-ink bg-surface-muted text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
          >
            <span class="min-w-0">
              <span class="block text-xs font-semibold text-text truncate">✓ ${escapeHtml(s.source1Title)}</span>
              <span class="block text-[11px] text-text-muted">${escapeHtml(s.source1Meta)}</span>
            </span>
            <span data-active-pill="cormen" class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-tint text-amber-text shrink-0">${escapeHtml(s.activeBadge)}</span>
          </button>

          <button
            type="button"
            data-demo-source="slides"
            data-testid="demo-source-slides"
            class="min-h-touch p-2.5 rounded-xl border border-border bg-surface hover:bg-surface-muted text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
          >
            <span class="min-w-0">
              <span class="block text-xs font-semibold text-text truncate">✓ ${escapeHtml(s.source2Title)}</span>
              <span class="block text-[11px] text-text-muted">${escapeHtml(s.source2Meta)}</span>
            </span>
            <span data-active-pill="slides" hidden class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-tint text-amber-text shrink-0">${escapeHtml(s.activeBadge)}</span>
          </button>

          <div class="p-2.5 rounded-xl border border-border bg-surface flex items-center justify-between gap-2">
            <span class="min-w-0">
              <span class="block text-xs font-semibold text-text truncate">✓ ${escapeHtml(s.source3Title)}</span>
              <span class="block text-[11px] text-text-muted">${escapeHtml(s.source3Meta)}</span>
            </span>
          </div>

          <div class="mt-auto pt-2 text-[11px] font-medium text-ink">
            ${escapeHtml(s.uploadOnFlyBadge)}
          </div>
        </div>

        <!-- Colonna 2: Pagina PDF centrale -->
        <div class="desktop:col-span-5 border-b desktop:border-b-0 desktop:border-r border-border p-5 bg-paper flex flex-col justify-between gap-4">
          <div id="demo-doc-cormen" class="rounded-xl border border-border bg-surface p-5 shadow-card flex flex-col gap-3">
            <div class="font-reading text-base font-semibold text-text">${escapeHtml(s.pdfHeadingCormen)}</div>
            <p class="m-0 font-reading text-sm leading-relaxed text-text">${escapeHtml(s.pdfBodyCormen1)}</p>
            <p class="m-0 font-reading text-sm leading-relaxed text-text">
              <span class="hl-yellow">${escapeHtml(s.pdfBodyCormen2)}</span>
            </p>
            <div class="p-3 rounded-lg bg-surface-muted border border-border font-mono text-xs text-text">
              ${escapeHtml(s.pdfFormulaCormen)}
            </div>
          </div>

          <div id="demo-doc-slides" hidden class="rounded-xl border border-border bg-surface p-5 shadow-card flex flex-col gap-3">
            <div class="font-reading text-base font-semibold text-text">${escapeHtml(s.pdfHeadingSlides)}</div>
            <p class="m-0 font-reading text-sm leading-relaxed text-text">
              <span class="hl-green">${escapeHtml(s.pdfBodySlides1)}</span>
            </p>
            <p class="m-0 font-reading text-sm leading-relaxed text-text">${escapeHtml(s.pdfBodySlides2)}</p>
          </div>

          <div class="flex items-center justify-between text-xs text-text-muted pt-1">
            <span id="demo-cross-toast" class="font-medium text-ink" data-toast-slides="${escapeHtml(s.crossJumpToastSlides)}" data-toast-cormen="${escapeHtml(s.crossJumpToastCormen)}">${escapeHtml(s.crossJumpHint)}</span>
            <span class="px-2 py-1 rounded-md border border-border bg-surface font-medium text-text shrink-0">[📄] [▤]</span>
          </div>
        </div>

        <!-- Colonna 3: Tutor Multi-Sorgente con citazioni cliccabili -->
        <div class="desktop:col-span-4 p-4 bg-surface flex flex-col gap-3">
          <div class="px-2.5 py-1.5 rounded-lg bg-amber-tint text-amber-text text-xs font-semibold">
            ${escapeHtml(s.tutorScopePill)}
          </div>
          <div class="p-3 rounded-xl bg-surface-muted text-xs font-medium text-text">
            «${escapeHtml(s.tutorQuestion)}»
          </div>
          <div class="text-xs leading-relaxed text-text flex flex-col gap-2">
            <p class="m-0">${escapeHtml(s.tutorAnswerIntro)}</p>
            <ul class="m-0 pl-4 flex flex-col gap-1.5">
              <li>${escapeHtml(s.tutorBullet1)}</li>
              <li>${escapeHtml(s.tutorBullet2)}</li>
            </ul>
          </div>
          <div class="flex flex-col gap-2 pt-1">
            <button
              type="button"
              data-demo-jump="slides"
              data-testid="demo-cite-slides"
              class="min-h-touch px-3 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-xs font-semibold text-ink text-left cursor-pointer transition-colors"
            >📖 ${escapeHtml(s.citeSlidesBtn)}</button>
            <button
              type="button"
              data-demo-jump="cormen"
              data-testid="demo-cite-cormen"
              class="min-h-touch px-3 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-xs font-semibold text-ink text-left cursor-pointer transition-colors"
            >📘 ${escapeHtml(s.citeCormenBtn)}</button>
          </div>
        </div>
      </div>

      <!-- PANNELLO 2: RITAGLIO FORMULE ✂️ & TUTOR MATEMATICO -->
      <div id="demo-panel-snip" role="tabpanel" aria-labelledby="demo-tab-snip" data-demo-panel="snip" hidden class="grid grid-cols-1 desktop:grid-cols-12">
        <div class="desktop:col-span-7 border-b desktop:border-b-0 desktop:border-r border-border p-6 bg-paper flex flex-col gap-4">
          <div class="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">
            ✂️ ${escapeHtml(s.snipBadge)}
          </div>
          <div class="rounded-xl border border-border bg-surface p-6 shadow-card flex flex-col gap-4">
            <div class="font-reading text-base font-semibold text-text">${escapeHtml(s.snipPdfHeading)}</div>
            <div class="p-4 rounded-xl border-2 border-dashed border-[#F2B544] bg-amber-tint flex flex-col gap-1.5">
              <span class="text-[11px] font-semibold uppercase tracking-wide text-amber-text">${escapeHtml(s.snipBoxLabel)}</span>
              <div class="font-reading text-xl font-semibold text-text">${escapeHtml(s.snipFormula)}</div>
            </div>
          </div>
        </div>
        <div class="desktop:col-span-5 p-6 bg-surface flex flex-col justify-between gap-4">
          <div class="flex flex-col gap-2.5">
            <div class="text-sm font-semibold text-text">${escapeHtml(s.snipTutorTitle)}</div>
            <p class="m-0 text-xs leading-relaxed text-text p-2.5 rounded-lg bg-surface-muted">${escapeHtml(s.snipStep1)}</p>
            <p class="m-0 text-xs leading-relaxed text-text p-2.5 rounded-lg bg-surface-muted">${escapeHtml(s.snipStep2)}</p>
            <p class="m-0 text-xs leading-relaxed font-semibold text-ink p-2.5 rounded-lg bg-paper border border-border">${escapeHtml(s.snipStep3)}</p>
          </div>
          <div class="px-3 py-2 rounded-lg bg-amber-tint text-amber-text text-xs font-semibold">
            ✓ ${escapeHtml(s.snipSaveBtn)}
          </div>
        </div>
      </div>

      <!-- PANNELLO 3: MAPPE CONCETTUALI & MINI-QUIZ INTERATTIVO -->
      <div id="demo-panel-studio" role="tabpanel" aria-labelledby="demo-tab-studio" data-demo-panel="studio" hidden class="grid grid-cols-1 desktop:grid-cols-12">
        <div class="desktop:col-span-6 border-b desktop:border-b-0 desktop:border-r border-border p-6 bg-paper flex flex-col gap-4">
          <div class="px-3 py-1.5 rounded-lg bg-amber-tint text-amber-text text-xs font-semibold self-start">
            ${escapeHtml(s.studioScopeBadge)}
          </div>
          <div class="text-sm font-semibold text-text">${escapeHtml(s.mindmapTitle)}</div>
          <div class="rounded-xl border border-border bg-surface p-4 flex flex-col gap-2.5 text-xs">
            <div class="px-3 py-2 rounded-lg bg-[#1F3A5F] text-white dark:bg-[#8FB3E0] dark:text-[#121417] font-semibold self-start">
              ${escapeHtml(s.mindmapRoot)}
            </div>
            <div class="pl-5 border-l-2 border-border-strong flex flex-col gap-2">
${s.mindmapBranches
  .map(
    (branch) => `              <div class="p-2.5 rounded-lg bg-surface-muted text-text font-medium">
                ${escapeHtml(branch.prefix)}<strong>${escapeHtml(branch.strong)}</strong>${escapeHtml(branch.suffix)}
              </div>`
  )
  .join('\n')}
            </div>
          </div>
        </div>

        <div class="desktop:col-span-6 p-6 bg-surface flex flex-col gap-3">
          <div class="text-sm font-semibold text-text">${escapeHtml(s.quizTitle)}</div>
          <p class="m-0 text-xs font-medium text-text">${escapeHtml(s.quizQuestion)}</p>
          <div class="flex flex-col gap-2">
            <button type="button" data-quiz-option="wrong" class="min-h-touch px-3.5 py-2 rounded-lg border border-border bg-paper hover:bg-surface-muted text-xs text-left text-text cursor-pointer transition-colors">
              ${escapeHtml(s.quizOptA)}
            </button>
            <button type="button" data-quiz-option="correct" data-testid="demo-quiz-correct" class="min-h-touch px-3.5 py-2 rounded-lg border border-border bg-paper hover:bg-surface-muted text-xs text-left text-text cursor-pointer transition-colors">
              ${escapeHtml(s.quizOptB)}
            </button>
            <button type="button" data-quiz-option="wrong" class="min-h-touch px-3.5 py-2 rounded-lg border border-border bg-paper hover:bg-surface-muted text-xs text-left text-text cursor-pointer transition-colors">
              ${escapeHtml(s.quizOptC)}
            </button>
          </div>
          <div
            id="demo-quiz-feedback"
            hidden
            data-msg-wrong="${escapeHtml(s.quizFeedbackWrong)}"
            data-msg-right="${escapeHtml(s.quizFeedbackRight)}"
            class="p-3 rounded-lg border border-border bg-surface-muted text-xs font-semibold text-text"
          ></div>
        </div>
      </div>

      <!-- PANNELLO 4: RIPASSO FSRS ANCHE OFFLINE -->
      <div id="demo-panel-fsrs" role="tabpanel" aria-labelledby="demo-tab-fsrs" data-demo-panel="fsrs" hidden class="p-6 bg-paper">
        <div class="max-w-2xl mx-auto rounded-2xl border border-border bg-surface p-6 shadow-card flex flex-col gap-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="px-3 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(s.fsrsBadge)}</span>
            <span class="text-xs text-text-muted">${escapeHtml(s.fsrsDeckLabel)}</span>
          </div>

          <div class="p-4 rounded-xl bg-surface-muted border border-border font-reading text-base leading-relaxed text-text">
            ${escapeHtml(s.fsrsQuestion)}
          </div>

          <div id="demo-fsrs-answer" hidden class="p-4 rounded-xl border border-ink bg-paper text-sm leading-relaxed text-text flex flex-col gap-2">
            <div class="font-semibold text-ink">${escapeHtml(s.fsrsAnswer)}</div>
            <div class="text-xs font-semibold text-text-muted">📖 ${escapeHtml(s.fsrsOpenBook)}</div>
          </div>

          <div class="flex flex-col gap-2 pt-1">
            <div>
              <button
                type="button"
                id="demo-fsrs-toggle"
                data-testid="demo-fsrs-toggle"
                data-label-show="${escapeHtml(s.fsrsRevealBtn)}"
                data-label-hide="${escapeHtml(s.fsrsHideBtn)}"
                class="min-h-touch px-4 rounded-lg bg-[#1F3A5F] text-white dark:bg-[#8FB3E0] dark:text-[#121417] text-xs font-semibold cursor-pointer"
              >${escapeHtml(s.fsrsRevealBtn)}</button>
            </div>

            <div id="demo-fsrs-ratings" data-testid="demo-fsrs-ratings" hidden class="flex flex-wrap items-center gap-2">
              ${s.fsrsRatings
                .map(
                  (r, idx) =>
                    `<button type="button" data-demo-fsrs-rating="${escapeHtml(r)}" data-testid="demo-fsrs-rating-${idx}" aria-pressed="false" class="min-h-touch min-w-touch px-3 rounded-lg border border-border-strong bg-surface hover:bg-surface-muted text-xs font-semibold text-text cursor-pointer transition-colors">${escapeHtml(r)}</button>`
                )
                .join('')}
            </div>

            <div
              id="demo-fsrs-feedback"
              data-testid="demo-fsrs-feedback"
              data-template="${escapeHtml(s.fsrsFeedbackTemplate)}"
              role="status"
              hidden
              class="p-3 rounded-xl border border-ink bg-ink-tint text-xs font-medium text-text"
            ></div>
          </div>
        </div>
      </div>

      <!-- PANNELLO 5: METODO FEYNMAN INVERSO CON VELO ANTI-SBIRCIATA -->
      <div id="demo-panel-feynman" role="tabpanel" aria-labelledby="demo-tab-feynman" data-demo-panel="feynman" hidden class="grid grid-cols-1 desktop:grid-cols-12">
        <div class="desktop:col-span-6 border-b desktop:border-b-0 desktop:border-r border-border p-6 bg-paper flex flex-col justify-between gap-4">
          <div class="flex flex-col gap-3">
            <span class="self-start px-3 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(s.feynmanBadge)}</span>

            <div id="demo-feynman-veil" data-testid="demo-feynman-veil" class="rounded-xl border-2 border-dashed border-border-strong bg-surface p-6 flex flex-col items-center justify-center text-center gap-2.5 min-h-[210px]">
              <span class="text-xs font-semibold uppercase tracking-wider text-ink">● ● ●</span>
              <div class="font-reading text-base font-semibold text-text">${escapeHtml(s.feynmanVeilTitle)}</div>
              <p class="m-0 text-xs leading-relaxed text-text-muted max-w-sm">${escapeHtml(s.feynmanVeilDesc)}</p>
            </div>

            <div id="demo-feynman-book" data-testid="demo-feynman-book" hidden class="rounded-xl border border-border bg-surface p-5 shadow-card flex flex-col gap-3 min-h-[210px]">
              <div class="font-reading text-base font-semibold text-text">${escapeHtml(s.pdfHeadingCormen)}</div>
              <p class="m-0 font-reading text-sm leading-relaxed text-text">${escapeHtml(s.pdfBodyCormen1)}</p>
              <p id="demo-feynman-highlight" class="m-0 font-reading text-sm leading-relaxed text-text p-2.5 rounded-lg bg-paper border border-border">
                <span class="hl-yellow">${escapeHtml(s.feynmanBookHighlight)}</span>
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              id="demo-feynman-veil-toggle"
              data-testid="demo-feynman-veil-toggle"
              aria-pressed="false"
              data-label-show="${escapeHtml(s.feynmanVeilShowBtn)}"
              data-label-hide="${escapeHtml(s.feynmanVeilHideBtn)}"
              class="min-h-touch px-4 rounded-lg border border-border-strong bg-surface hover:bg-surface-muted text-xs font-semibold text-text cursor-pointer transition-colors"
            >${escapeHtml(s.feynmanVeilShowBtn)}</button>
          </div>
        </div>

        <div class="desktop:col-span-6 p-6 bg-surface flex flex-col gap-3">
          <div class="text-xs font-semibold uppercase tracking-wider text-text-muted">${escapeHtml(s.feynmanStudentLabel)}</div>
          <div class="p-3 rounded-xl bg-surface-muted border border-border text-xs leading-relaxed text-text">
            ${escapeHtml(s.feynmanStudentText)}
          </div>

          <div class="flex flex-col gap-2">
            <div class="p-3 rounded-xl border border-border bg-paper flex flex-col gap-1">
              <span class="text-xs font-semibold text-success">✓ ${escapeHtml(s.feynmanOkTitle)}</span>
              <span class="text-xs text-text leading-relaxed">${escapeHtml(s.feynmanOkBody)}</span>
            </div>
            <div class="p-3 rounded-xl border border-border bg-paper flex flex-col gap-1">
              <span class="self-start px-2 py-0.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(s.feynmanWarnTitle)}</span>
              <span class="text-xs text-text leading-relaxed">${escapeHtml(s.feynmanWarnBody)}</span>
            </div>
            <div class="p-3 rounded-xl border border-danger-border bg-paper flex flex-col gap-1">
              <span class="text-xs font-semibold text-danger">✕ ${escapeHtml(s.feynmanMissTitle)}</span>
              <span class="text-xs text-text leading-relaxed">${escapeHtml(s.feynmanMissBody)}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              id="demo-feynman-cite"
              data-testid="demo-feynman-cite"
              class="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-xs font-semibold text-ink cursor-pointer transition-colors"
            >📖 ${escapeHtml(s.feynmanCiteBtn)}</button>
            <span class="px-3 py-1.5 rounded-lg bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(s.feynmanCardsHint)}</span>
          </div>
        </div>
      </div>

      <!-- PANNELLO 6: MODALITÀ ESAME & TERMOMETRO FSRS SULL'INDICE -->
      <div id="demo-panel-exam" role="tabpanel" aria-labelledby="demo-tab-exam" data-demo-panel="exam" hidden class="flex flex-col">
        <div class="px-6 py-4 bg-surface-muted border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-col gap-1">
            <span class="self-start px-3 py-0.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(s.examBadge)}</span>
            <div class="font-reading text-lg font-semibold text-text">${escapeHtml(s.examTitle)}</div>
            <div class="text-xs text-text-muted">${escapeHtml(s.examPhasePill)}</div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${s.examDailyStats
              .map(
                (stat) =>
                  `<span class="px-3 py-1.5 rounded-lg border border-border bg-surface text-xs font-semibold text-text">${escapeHtml(stat)}</span>`
              )
              .join('')}
          </div>
        </div>

        <div class="grid grid-cols-1 desktop:grid-cols-12">
          <div class="desktop:col-span-6 border-b desktop:border-b-0 desktop:border-r border-border p-6 bg-paper flex flex-col gap-3">
            <div class="text-xs font-semibold uppercase tracking-wider text-text-muted">${escapeHtml(s.examTocTitle)}</div>
            <div class="flex flex-col gap-2">
${s.examChapters
  .map((ch) => {
    const isDefault = ch.id === defaultExamChapter.id;
    return `              <button
                type="button"
                data-demo-exam-chapter="${escapeHtml(ch.id)}"
                data-testid="demo-exam-chapter-${escapeHtml(ch.id)}"
                aria-pressed="${isDefault ? 'true' : 'false'}"
                data-detail-title="${escapeHtml(ch.detailTitle)}"
                data-detail-body="${escapeHtml(ch.detailBody)}"
                data-detail-action="${escapeHtml(ch.detailAction)}"
                class="min-h-touch p-3 rounded-xl border ${isDefault ? 'border-ink bg-surface-muted' : 'border-border bg-surface hover:bg-surface-muted'} text-left flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
              >
                <span class="text-xs font-semibold text-text">${escapeHtml(ch.label)}</span>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${examToneClasses(ch.statusTone)}">${escapeHtml(ch.score)}</span>
              </button>`;
  })
  .join('\n')}
            </div>
          </div>

          <div class="desktop:col-span-6 p-6 bg-surface flex flex-col justify-between gap-4">
            <div class="rounded-xl border border-border bg-paper p-5 flex flex-col gap-3">
              <div id="demo-exam-detail-title" data-testid="demo-exam-detail-title" class="font-reading text-base font-semibold text-text">${escapeHtml(defaultExamChapter.detailTitle)}</div>
              <p id="demo-exam-detail-body" class="m-0 text-xs leading-relaxed text-text-muted">${escapeHtml(defaultExamChapter.detailBody)}</p>
              <div id="demo-exam-detail-action" class="px-3 py-2 rounded-lg bg-surface border border-border text-xs font-semibold text-ink">${escapeHtml(defaultExamChapter.detailAction)}</div>
            </div>

            <div class="text-xs text-text-muted">
              ✓ ${escapeHtml(s.examFooterNote)}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="mt-6 flex justify-center">
      <a
        href="${defaultAppUrl}/demo?lang=${c.lang}"
        data-app-path="/demo?lang=${c.lang}"
        data-testid="showcase-live-demo-cta"
        class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-sm sidebar:text-base font-semibold text-ink no-underline shadow-card transition-colors inline-flex items-center gap-2"
      >${escapeHtml(s.liveDemoCta)} <span aria-hidden="true">→</span></a>
    </div>
  </section>`;
}

function renderFooterAndCookieBanner(c, localeSwitchHref = c.localeSwitchHref) {
  const cb = c.cookieBanner;
  const g = GUIDES_COPY[c.lang];
  const calcTool = TOOLS_COPY[c.lang].examCalculator;
  const ankiTool = TOOLS_COPY[c.lang].ankiConverter;
  const guideLinks = Object.entries(g.pages);
  return `
  <footer class="border-t border-border bg-surface-muted">
    <div class="max-w-6xl mx-auto px-4 sidebar:px-6 py-12 grid grid-cols-1 sidebar:grid-cols-2 desktop:grid-cols-12 gap-8">
      <div class="desktop:col-span-3 flex flex-col gap-3">
        <a href="${c.paths.home}" class="min-h-touch self-start inline-flex items-center gap-2.5 no-underline">
          ${renderLogoSvg(26)}
          <span class="font-reading text-2xl font-semibold text-ink">Ancora Study</span>
        </a>
        <p class="m-0 text-sm text-text-muted max-w-sm leading-relaxed">${escapeHtml(c.footer.tagline)}</p>
        <p class="m-0 text-xs text-text-muted">${escapeHtml(c.footer.copyright)}</p>
      </div>

      <div class="desktop:col-span-3 flex flex-col gap-1">
        <div class="text-xs font-semibold uppercase tracking-wider text-text mb-1">${escapeHtml(c.footer.colGuides)}</div>
        <a href="${calcTool.path}" data-testid="footer-tool-exam-calculator" class="min-h-touch inline-flex items-center text-sm font-semibold text-ink hover:underline no-underline">${escapeHtml(calcTool.footerLabel)}</a>
        <a href="${ankiTool.path}" data-testid="footer-tool-anki-converter" class="min-h-touch inline-flex items-center text-sm font-semibold text-ink hover:underline no-underline">${escapeHtml(ankiTool.footerLabel)}</a>
        ${guideLinks
          .map(
            ([key, page]) =>
              `<a href="${page.path}" data-testid="footer-guide-${key}" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(page.breadcrumbLabel)}</a>`
          )
          .join('\n        ')}
      </div>

      <div class="desktop:col-span-3 flex flex-col gap-1">
        <div class="text-xs font-semibold uppercase tracking-wider text-text mb-1">${escapeHtml(c.footer.colLegal)}</div>
        <a href="${c.paths.privacy}" data-testid="footer-privacy-link" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.privacyLink)}</a>
        <a href="${c.paths.cookies}" data-testid="footer-cookie-policy-link" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.cookiePolicyLink)}</a>
        <a href="${c.paths.terms}" data-testid="footer-terms-link" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.termsLink)}</a>
        <a href="${c.paths.refund}" data-testid="footer-refund-link" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.refundLink)}</a>
        <button
          type="button"
          data-open-cookie-prefs="true"
          data-testid="footer-cookie-preferences"
          class="min-h-touch self-start inline-flex items-center bg-transparent border-0 p-0 text-sm font-semibold text-ink hover:underline cursor-pointer"
        >${escapeHtml(c.footer.cookiePrefsBtn)}</button>
      </div>

      <div class="desktop:col-span-3 flex flex-col gap-1">
        <div class="text-xs font-semibold uppercase tracking-wider text-text mb-1">${escapeHtml(c.footer.colContacts)}</div>
        <a href="mailto:info@ancora.study" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.supportEmailLabel)}</a>
        <a href="mailto:privacy@ancora.study" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">privacy@ancora.study</a>
        <a href="mailto:abuse@ancora.study" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">abuse@ancora.study</a>
        <p data-testid="footer-operator-address" class="m-0 py-1.5 text-xs text-text-muted leading-relaxed">${escapeHtml(c.footer.operatorAddress)}</p>
        <a href="https://github.com/marcorocci/ancora.study" target="_blank" rel="noopener noreferrer" data-testid="footer-github-link" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.githubLink)}</a>
        <a href="https://www.youtube.com/@ancora_study" target="_blank" rel="noopener noreferrer" data-testid="footer-youtube-link" class="min-h-touch inline-flex items-center text-sm text-text-muted hover:text-text no-underline">${escapeHtml(c.footer.youtubeLink)}</a>
        <a href="${localeSwitchHref}" data-locale-switch-target="${c.lang === 'it' ? 'en' : 'it'}" class="min-h-touch inline-flex items-center text-sm font-semibold text-ink hover:underline no-underline">${escapeHtml(c.localeSwitchTitle)} (${escapeHtml(c.localeSwitchLabel)})</a>
      </div>
    </div>
  </footer>

  <!-- Banner Cookie & Privacy conforme alle Linee Guida del Garante Privacy italiano (10 giugno 2021):
       - Pari evidenza grafica tra «Rifiuta» e «Accetta tutti»
       - Pulsante ✕ in alto a destra che mantiene le impostazioni di default (= solo tecnici necessari)
       - Pannello granulare «Personalizza» e blocco preventivo di qualsiasi script statistico
       - data-nosnippet evita che il testo legale del banner entri negli snippet Google -->
  <aside
    id="cookie-banner"
    data-testid="cookie-banner"
    data-nosnippet
    aria-label="${escapeHtml(cb.regionAria)}"
    hidden
    class="fixed bottom-0 inset-x-0 z-50 p-2 sidebar:p-4 pointer-events-none"
  >
    <div class="max-w-4xl mx-auto max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-2xl border-2 border-border-strong bg-surface text-text shadow-floating p-2.5 sidebar:p-5 pointer-events-auto flex flex-col gap-2 sidebar:gap-3">
      <div class="flex items-start justify-between gap-2 sidebar:gap-3">
        <div class="flex flex-col gap-1 min-w-0">
          <h2 class="hidden sidebar:block m-0 font-reading text-lg font-semibold text-text">${escapeHtml(cb.title)}</h2>
          <p class="hidden sidebar:block m-0 text-sm leading-relaxed text-text-muted">
            ${cb.bodyHtml}
          </p>
          <p class="sidebar:hidden m-0 text-[11px] leading-snug text-text-muted">
            ${cb.mobileBodyHtml}
          </p>
        </div>

        <button
          type="button"
          id="cookie-close-x"
          data-testid="cookie-close-x"
          aria-label="${escapeHtml(cb.closeAria)}"
          title="${escapeHtml(cb.closeAria)}"
          class="min-h-touch min-w-touch shrink-0 inline-flex items-center justify-center rounded-lg border border-border bg-surface-muted text-text hover:bg-paper cursor-pointer font-semibold"
        >✕</button>
      </div>

      <!-- Pannello granulare espandibile «Personalizza» -->
      <div id="cookie-customize-panel" data-testid="cookie-customize-panel" hidden class="rounded-xl border border-border bg-paper p-4 flex flex-col gap-3">
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-divider">
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold text-text">${escapeHtml(cb.necessaryTitle)}</span>
            <span class="text-xs text-text-muted leading-relaxed">${escapeHtml(cb.necessaryDesc)}</span>
          </div>
          <span class="px-2.5 py-1 rounded-full bg-surface-muted border border-border text-xs font-semibold text-text shrink-0">
            ${escapeHtml(cb.necessaryBadge)}
          </span>
        </div>

        <label for="cookie-analytics-checkbox" class="flex items-start justify-between gap-3 cursor-pointer">
          <span class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold text-text">${escapeHtml(cb.analyticsTitle)}</span>
            <span class="text-xs text-text-muted leading-relaxed">${escapeHtml(cb.analyticsDesc)}</span>
          </span>
          <span class="min-h-touch min-w-touch inline-flex items-center justify-center shrink-0">
            <input
              id="cookie-analytics-checkbox"
              data-testid="cookie-analytics-checkbox"
              type="checkbox"
              class="w-5 h-5 accent-[#1F3A5F] cursor-pointer"
            />
          </span>
        </label>
      </div>

      <!-- Azioni con PARI EVIDENZA GRAFICA tra Rifiuta e Accetta tutti (1 riga compatta anche a 360 px) -->
      <div class="flex flex-wrap items-center justify-end gap-1.5 sidebar:gap-2.5">
        <button
          type="button"
          id="cookie-customize-btn"
          data-testid="cookie-customize-btn"
          aria-expanded="false"
          aria-controls="cookie-customize-panel"
          class="min-h-touch px-2.5 sidebar:px-4 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-text cursor-pointer transition-colors mr-auto whitespace-nowrap"
        >${escapeHtml(cb.customizeBtn)}</button>

        <button
          type="button"
          id="cookie-save-prefs-btn"
          data-testid="cookie-save-prefs-btn"
          hidden
          class="min-h-touch px-3 sidebar:px-5 rounded-lg border-2 border-[#1F3A5F] bg-paper hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-[#1F3A5F] dark:border-[#8FB3E0] dark:text-[#8FB3E0] cursor-pointer transition-colors whitespace-nowrap"
        >${escapeHtml(cb.savePrefsBtn)}</button>

        <button
          type="button"
          id="cookie-reject-btn"
          data-testid="cookie-reject-btn"
          class="min-h-touch px-3 sidebar:px-5 rounded-lg border-2 border-[#1F3A5F] bg-surface hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-[#1F3A5F] dark:border-[#8FB3E0] dark:text-[#8FB3E0] cursor-pointer transition-colors whitespace-nowrap"
        >${escapeHtml(cb.rejectBtn)}</button>

        <button
          type="button"
          id="cookie-accept-btn"
          data-testid="cookie-accept-btn"
          class="min-h-touch px-3 sidebar:px-5 rounded-lg border-2 border-[#1F3A5F] bg-[#1F3A5F] hover:bg-[#152A45] text-xs sidebar:text-sm font-semibold text-white dark:border-[#8FB3E0] dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] cursor-pointer transition-colors whitespace-nowrap"
        >${escapeHtml(cb.acceptBtn)}</button>
      </div>
    </div>
  </aside>

  <div
    id="cookie-toast"
    data-testid="cookie-toast"
    data-nosnippet
    role="status"
    aria-live="polite"
    hidden
    data-saved-msg="${escapeHtml(cb.savedFeedback)}"
    class="fixed bottom-4 right-4 z-40 px-4 py-2.5 rounded-xl bg-[#1F3A5F] text-white dark:bg-[#8FB3E0] dark:text-[#121417] text-xs font-semibold shadow-raised"
  >${escapeHtml(cb.savedFeedback)}</div>`;
}

function renderHomePage(locale) {
  const c = LANDING_COPY[locale];
  const jsonLd = [
    ORGANIZATION_JSON_LD,
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Ancora Study',
      alternateName: 'Ancora',
      url: 'https://ancora.study/',
      inLanguage: ['it', 'en'],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'Ancora Study',
      alternateName: 'Ancora',
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Web, iOS, Android, Windows, macOS, Linux',
      inLanguage: ['it', 'en'],
      url: c.meta.canonical,
      featureList: c.schemaFeatures,
      offers: [
        {
          '@type': 'Offer',
          name: c.pricing.free.name,
          price: '0',
          priceCurrency: 'EUR',
        },
        {
          '@type': 'Offer',
          name: `${c.pricing.pro.name} (Monthly)`,
          price: '7.90',
          priceCurrency: 'EUR',
        },
        {
          '@type': 'Offer',
          name: `${c.pricing.pro.name} (Annual)`,
          price: '59.00',
          priceCurrency: 'EUR',
        },
        {
          '@type': 'Offer',
          name: locale === 'it' ? 'Pass Sessione d’Esame (90 giorni)' : 'Exam Session Pass (90 days)',
          price: '19.00',
          priceCurrency: 'EUR',
        },
      ],
      description: c.meta.description,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: c.faq.items.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ];

  return `${renderHead({
    lang: c.lang,
    title: c.meta.title,
    description: c.meta.description,
    canonical: c.meta.canonical,
    itHref: '/',
    enHref: '/en/',
    ogLocale: c.meta.ogLocale,
    ogLocaleAlternate: c.meta.ogLocaleAlternate,
    ogImage: c.meta.ogImage,
    ogImageAlt: c.meta.ogImageAlt,
    jsonLd,
  })}
<body class="bg-paper text-text flex flex-col min-h-screen">
  ${renderNavbar(c, c.localeSwitchHref, true)}

  <main id="main-content" class="flex-grow">
    <!-- HERO EDITORIALE -->
    <section class="max-w-5xl mx-auto px-4 sidebar:px-6 pt-8 pb-10 sidebar:pt-16 sidebar:pb-14 text-center flex flex-col items-center gap-5 sidebar:gap-6">
      <span class="px-3.5 py-1.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold tracking-wide">
        ${escapeHtml(c.hero.eyebrow)}
      </span>

      <h1 class="m-0 font-reading text-3xl sidebar:text-5xl desktop:text-[54px] font-semibold leading-[1.15] tracking-tight text-text max-w-4xl">
        ${escapeHtml(c.hero.titleLine1)}
        <span class="block text-ink mt-1">${escapeHtml(c.hero.titleLine2)}</span>
      </h1>

      <p class="m-0 text-base sidebar:text-lg leading-relaxed text-text-muted max-w-3xl">
        ${escapeHtml(c.hero.subtitle)}
      </p>

      <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
        <a
          href="${defaultAppUrl}/register"
          data-app-path="/register"
          data-testid="hero-register-cta"
          class="min-h-touch px-6 py-3 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-base font-semibold no-underline shadow-raised transition-colors inline-flex items-center gap-2"
        >${escapeHtml(c.hero.ctaPrimary)} <span aria-hidden="true">→</span></a>

        <a
          href="${defaultAppUrl}/demo?lang=${c.lang}"
          data-app-path="/demo?lang=${c.lang}"
          data-testid="hero-demo-cta"
          class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-base font-semibold text-text no-underline transition-colors inline-flex items-center gap-2"
        >${escapeHtml(c.hero.ctaSecondary)} <span aria-hidden="true">→</span></a>
      </div>

      <p class="m-0 text-xs text-text-muted">${escapeHtml(c.hero.trustNote)}</p>
    </section>

    <!-- MOCKUP INTERATTIVO HTML/CSS DEL WORKSPACE A 3 COLONNE -->
    ${renderInteractiveShowcase(c)}

    <!-- PERCHÉ ANCORA È DIVERSA (6 CARD EDITORIALI) -->
    <section id="differenza" class="border-t border-divider bg-surface py-16 sidebar:py-24">
      <div class="max-w-6xl mx-auto px-4 sidebar:px-6 flex flex-col gap-10">
        <div class="max-w-3xl flex flex-col gap-3">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(c.difference.eyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text leading-tight">${escapeHtml(c.difference.title)}</h2>
          <p class="m-0 text-base text-text-muted leading-relaxed">${escapeHtml(c.difference.subtitle)}</p>
        </div>

        <div class="grid grid-cols-1 sidebar:grid-cols-2 desktop:grid-cols-3 gap-5">
          ${c.difference.cards
            .map(
              (card) => `
            <article class="rounded-2xl border border-border bg-paper p-6 flex flex-col gap-3">
              <span class="self-start px-2.5 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(card.tag)}</span>
              <h3 class="m-0 font-reading text-lg font-semibold text-text leading-snug">${escapeHtml(card.title)}</h3>
              <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(card.body)}</p>${
                card.guideHref && card.guideLinkLabel
                  ? `
              <a href="${card.guideHref}" class="mt-auto min-h-touch self-start inline-flex items-center gap-1 text-xs font-semibold text-ink hover:underline no-underline">${escapeHtml(card.guideLinkLabel)} <span aria-hidden="true">→</span></a>`
                  : ''
              }
            </article>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- IL FLUSSO DI STUDIO IN 4 PASSI -->
    <section id="flusso" class="border-t border-divider bg-paper py-16 sidebar:py-24">
      <div class="max-w-6xl mx-auto px-4 sidebar:px-6 flex flex-col gap-10">
        <div class="max-w-3xl flex flex-col gap-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(c.workflow.eyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text leading-tight">${escapeHtml(c.workflow.title)}</h2>
        </div>

        <div class="grid grid-cols-1 sidebar:grid-cols-2 desktop:grid-cols-4 gap-5">
          ${c.workflow.steps
            .map(
              (step) => `
            <div class="rounded-2xl border border-border bg-surface p-6 shadow-card flex flex-col gap-3">
              <span class="font-reading text-2xl font-semibold text-ink">${escapeHtml(step.num)}</span>
              <h3 class="m-0 font-reading text-lg font-semibold text-text">${escapeHtml(step.title)}</h3>
              <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(step.body)}</p>
            </div>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- PRIVACY UE, BYOK & PORTABILITÀ MARKDOWN -->
    <section id="privacy-byok" class="border-t border-divider bg-surface py-16 sidebar:py-24">
      <div class="max-w-6xl mx-auto px-4 sidebar:px-6 flex flex-col gap-10">
        <div class="max-w-3xl flex flex-col gap-3">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(c.trust.eyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text leading-tight">${escapeHtml(c.trust.title)}</h2>
          <p class="m-0 text-base text-text-muted leading-relaxed">${escapeHtml(c.trust.lead)}</p>
        </div>

        <div class="grid grid-cols-1 desktop:grid-cols-3 gap-5">
          ${c.trust.pillars
            .map(
              (p) => `
            <div class="rounded-2xl border border-border bg-paper p-6 flex flex-col gap-2.5">
              <h3 class="m-0 font-reading text-lg font-semibold text-text">${escapeHtml(p.title)}</h3>
              <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(p.body)}</p>
            </div>`
            )
            .join('')}
        </div>

        <div data-testid="home-google-compliance" class="rounded-2xl border border-border-strong bg-paper p-6 flex flex-col gap-3">
          <h3 class="m-0 font-reading text-lg font-semibold text-text">${escapeHtml(c.trust.googleCompliance.title)}</h3>
          <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(c.trust.googleCompliance.body)}</p>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <a
              href="${c.paths.privacy}"
              data-testid="home-compliance-privacy-link"
              class="min-h-touch px-4 py-2 rounded-lg border border-border-strong bg-surface hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-ink no-underline inline-flex items-center transition-colors"
            >${escapeHtml(c.trust.googleCompliance.privacyBtn)}</a>
            <a
              href="${c.paths.terms}"
              data-testid="home-compliance-terms-link"
              class="min-h-touch px-4 py-2 rounded-lg border border-border-strong bg-surface hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-ink no-underline inline-flex items-center transition-colors"
            >${escapeHtml(c.trust.googleCompliance.termsBtn)}</a>
          </div>
        </div>
      </div>
    </section>

    <!-- PIANI E PREZZI (FREE + PRO + PASS SESSIONE D'ESAME) -->
    <section id="prezzi" class="border-t border-divider bg-paper py-16 sidebar:py-24">
      <div class="max-w-5xl mx-auto px-4 sidebar:px-6 flex flex-col gap-10">
        <div class="text-center max-w-2xl mx-auto flex flex-col gap-2.5">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(c.pricing.eyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text">${escapeHtml(c.pricing.title)}</h2>
          <p class="m-0 text-base text-text-muted">${escapeHtml(c.pricing.subtitle)}</p>
        </div>

        <div class="grid grid-cols-1 desktop:grid-cols-2 gap-6 items-stretch">
          <!-- Piano Free -->
          <div class="rounded-2xl border-2 border-ink bg-surface p-7 shadow-card flex flex-col justify-between gap-6">
            <div class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="m-0 font-reading text-2xl font-semibold text-text">${escapeHtml(c.pricing.free.name)}</h3>
                <span class="px-3 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(c.pricing.free.badge)}</span>
              </div>
              <div class="flex items-baseline gap-2">
                <span class="font-reading text-4xl font-semibold text-text">${escapeHtml(c.pricing.free.price)}</span>
                <span class="text-xs text-text-muted">${escapeHtml(c.pricing.free.period)}</span>
              </div>
              <p class="m-0 text-sm text-text-muted">${escapeHtml(c.pricing.free.description)}</p>
              <ul class="m-0 pl-0 list-none flex flex-col gap-2.5 pt-2">
                ${c.pricing.free.features
                  .map(
                    (f) =>
                      `<li class="text-sm text-text flex items-start gap-2"><span class="text-success font-bold shrink-0" aria-hidden="true">✓</span><span>${escapeHtml(f)}</span></li>`
                  )
                  .join('')}
              </ul>
            </div>

            <a
              href="${defaultAppUrl}/register"
              data-app-path="/register"
              data-testid="pricing-free-cta"
              class="min-h-touch px-5 py-3 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-center text-sm font-semibold no-underline transition-colors inline-flex items-center justify-center"
            >${escapeHtml(c.pricing.free.cta)} →</a>
          </div>

          <!-- Piano Pro (Fase 15: Paddle Merchant of Record + AI inclusa) -->
          <div class="rounded-2xl border border-border-strong bg-surface-muted p-7 flex flex-col justify-between gap-6">
            <div class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="m-0 font-reading text-2xl font-semibold text-text">${escapeHtml(c.pricing.pro.name)}</h3>
                <span class="px-3 py-1 rounded-full border border-border-strong bg-surface text-xs font-semibold text-text">${escapeHtml(c.pricing.pro.badge)}</span>
              </div>
              <div class="flex items-baseline gap-2">
                <span class="font-reading text-3xl font-semibold text-text">${escapeHtml(c.pricing.pro.price)}</span>
              </div>
              <span class="text-xs text-text-muted -mt-2">${escapeHtml(c.pricing.pro.period)}</span>
              <p class="m-0 text-sm text-text-muted">${escapeHtml(c.pricing.pro.description)}</p>
              <ul class="m-0 pl-0 list-none flex flex-col gap-2.5 pt-2">
                ${c.pricing.pro.features
                  .map(
                    (f) =>
                      `<li class="text-sm text-text flex items-start gap-2"><span class="text-ink font-bold shrink-0" aria-hidden="true">•</span><span>${escapeHtml(f)}</span></li>`
                  )
                  .join('')}
              </ul>
              <p class="m-0 text-sm font-medium text-text" data-testid="pricing-session-pass-note">${escapeHtml(c.pricing.pro.sessionPassNote)}</p>
            </div>

            <a
              href="${defaultAppUrl}/billing"
              data-app-path="/billing"
              data-testid="pricing-pro-cta"
              class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-surface hover:bg-paper text-center text-sm font-semibold text-text no-underline transition-colors inline-flex items-center justify-center"
            >${escapeHtml(c.pricing.pro.cta)}</a>
          </div>
        </div>

        <div
          data-testid="pricing-refund-note"
          class="rounded-xl border border-border bg-surface px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm text-text-muted"
        >
          <span>${escapeHtml(c.pricing.refundNote)}</span>
          <a
            href="${c.paths.refund}"
            data-testid="pricing-refund-link"
            class="min-h-touch px-2 inline-flex items-center gap-1 font-semibold text-ink hover:underline no-underline shrink-0"
          >${escapeHtml(c.pricing.refundLinkLabel)} <span aria-hidden="true">→</span></a>
        </div>
      </div>
    </section>

    <!-- FAQ -->
    <section id="faq" class="border-t border-divider bg-surface py-16 sidebar:py-24">
      <div class="max-w-3xl mx-auto px-4 sidebar:px-6 flex flex-col gap-8">
        <div class="flex flex-col gap-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(c.faq.eyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text">${escapeHtml(c.faq.title)}</h2>
        </div>

        <div class="flex flex-col gap-3">
          ${c.faq.items
            .map(
              (item) => `
            <details class="rounded-xl border border-border bg-paper overflow-hidden">
              <summary class="min-h-touch px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer text-sm sidebar:text-base font-semibold text-text">
                <span>${escapeHtml(item.q)}</span>
                <span class="faq-chevron text-text-muted transition-transform shrink-0" aria-hidden="true">▾</span>
              </summary>
              <div class="px-5 pb-4 text-sm text-text-muted leading-relaxed border-t border-divider pt-3">
                ${escapeHtml(item.a)}
              </div>
            </details>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- GUIDE E CONFRONTI VERTICALI (INTERNAL LINKING SEO) -->
    <section id="guide" class="border-t border-divider bg-paper py-16 sidebar:py-20">
      <div class="max-w-6xl mx-auto px-4 sidebar:px-6 flex flex-col gap-8">
        <div class="max-w-3xl flex flex-col gap-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(c.guidesSection.eyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text leading-tight">${escapeHtml(c.guidesSection.title)}</h2>
          <p class="m-0 text-base text-text-muted leading-relaxed">${escapeHtml(c.guidesSection.subtitle)}</p>
        </div>

        <div class="grid grid-cols-1 desktop:grid-cols-2 gap-5">
          <article class="rounded-2xl border-2 border-ink bg-surface p-6 shadow-card flex flex-col justify-between gap-4">
            <div class="flex flex-col gap-2">
              <span class="self-start px-2.5 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(TOOLS_COPY[locale].examCalculator.homeCard.badge)}</span>
              <h3 class="m-0 font-reading text-xl font-semibold text-text leading-snug">${escapeHtml(TOOLS_COPY[locale].examCalculator.homeCard.title)}</h3>
              <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(TOOLS_COPY[locale].examCalculator.homeCard.desc)}</p>
            </div>
            <a
              href="${TOOLS_COPY[locale].examCalculator.path}"
              data-testid="home-tool-exam-calculator"
              class="min-h-touch self-start px-5 py-2.5 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold no-underline inline-flex items-center justify-center gap-2 transition-colors"
            >${escapeHtml(TOOLS_COPY[locale].examCalculator.homeCard.cta)} <span aria-hidden="true">→</span></a>
          </article>

          <article class="rounded-2xl border-2 border-ink bg-surface p-6 shadow-card flex flex-col justify-between gap-4">
            <div class="flex flex-col gap-2">
              <span class="self-start px-2.5 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(TOOLS_COPY[locale].ankiConverter.homeCard.badge)}</span>
              <h3 class="m-0 font-reading text-xl font-semibold text-text leading-snug">${escapeHtml(TOOLS_COPY[locale].ankiConverter.homeCard.title)}</h3>
              <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(TOOLS_COPY[locale].ankiConverter.homeCard.desc)}</p>
            </div>
            <a
              href="${TOOLS_COPY[locale].ankiConverter.path}"
              data-testid="home-tool-anki-converter"
              class="min-h-touch self-start px-5 py-2.5 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold no-underline inline-flex items-center justify-center gap-2 transition-colors"
            >${escapeHtml(TOOLS_COPY[locale].ankiConverter.homeCard.cta)} <span aria-hidden="true">→</span></a>
          </article>
        </div>

        <div class="grid grid-cols-1 sidebar:grid-cols-2 desktop:grid-cols-3 gap-5">
          ${Object.entries(GUIDES_COPY[locale].pages)
            .map(
              ([key, page]) => `
            <article class="rounded-2xl border border-border bg-surface p-6 shadow-card flex flex-col justify-between gap-4">
              <div class="flex flex-col gap-2.5">
                <span class="self-start px-2.5 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(page.cardTag)}</span>
                <h3 class="m-0 font-reading text-lg font-semibold text-text leading-snug">${escapeHtml(page.cardTitle)}</h3>
                <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(page.cardDesc)}</p>
              </div>
              <a
                href="${page.path}"
                data-testid="home-guide-${key}"
                class="min-h-touch self-start inline-flex items-center gap-1.5 text-sm font-semibold text-ink hover:underline no-underline"
              >${escapeHtml(c.guidesSection.readMore)} <span aria-hidden="true">→</span></a>
            </article>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- CTA FINALE -->
    <section class="border-t border-divider bg-surface py-16 sidebar:py-20">
      <div class="max-w-4xl mx-auto px-4 sidebar:px-6 text-center flex flex-col items-center gap-5">
        <h2 class="m-0 font-reading text-2xl sidebar:text-4xl font-semibold text-text max-w-2xl">${escapeHtml(c.finalCta.title)}</h2>
        <p class="m-0 text-base text-text-muted max-w-xl">${escapeHtml(c.finalCta.subtitle)}</p>
        <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
          <a
            href="${defaultAppUrl}/register"
            data-app-path="/register"
            class="min-h-touch px-6 py-3 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-base font-semibold no-underline inline-flex items-center"
          >${escapeHtml(c.finalCta.primary)} →</a>
          <a
            href="${defaultAppUrl}/demo?lang=${c.lang}"
            data-app-path="/demo?lang=${c.lang}"
            data-testid="final-demo-cta"
            class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center gap-1.5"
          >${escapeHtml(c.finalCta.demo)} <span aria-hidden="true">→</span></a>
          <a
            href="${defaultAppUrl}/login"
            data-app-path="/login"
            class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-sm font-semibold text-text no-underline inline-flex items-center"
          >${escapeHtml(c.finalCta.secondary)}</a>
        </div>
      </div>
    </section>
  </main>

  ${renderFooterAndCookieBanner(c)}
</body>
</html>
`;
}

function renderLegalTable(cols, rows) {
  return `
  <div class="border border-border rounded-xl overflow-hidden">
    <table class="w-full table-fixed border-collapse text-xs sidebar:text-sm break-words">
      <thead>
        <tr class="border-b border-divider bg-surface-muted text-[11px] sidebar:text-xs uppercase text-text-muted">
          ${cols.map((col) => `<th class="p-2.5 sidebar:p-3 text-left font-semibold">${escapeHtml(col)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (row) => `
          <tr class="border-b border-divider last:border-b-0">
            ${row
              .map(
                (cell, idx) =>
                  `<td class="p-2.5 sidebar:p-3 align-top ${idx === 0 ? 'font-medium text-text' : 'text-text-muted'}">${escapeHtml(cell)}</td>`
              )
              .join('')}
          </tr>`
          )
          .join('')}
      </tbody>
    </table>
  </div>`;
}

function renderLegalPage(locale, kind) {
  const c = LANDING_COPY[locale];
  const l = LEGAL_COPY[locale];
  const doc = l[kind];
  const pathKey = kind === 'cookies' ? 'cookies' : kind;
  const itHref = LANDING_COPY.it.paths[pathKey];
  const enHref = LANDING_COPY.en.paths[pathKey];
  const switchHref = locale === 'it' ? enHref : itHref;
  const canonical = `https://ancora.study${c.paths[pathKey]}`;

  let extraContent = '';
  if (kind === 'privacy') {
    extraContent = `
      <section class="flex flex-col gap-3">
        <h2 class="m-0 font-reading text-xl font-semibold text-text">${escapeHtml(doc.providersTitle)}</h2>
        ${renderLegalTable(doc.providersCols, doc.providers)}
      </section>
      <section class="flex flex-col gap-3">
        <h2 class="m-0 font-reading text-xl font-semibold text-text">${escapeHtml(doc.retentionTitle)}</h2>
        ${renderLegalTable(doc.retentionCols, doc.retentions)}
      </section>`;
  } else if (kind === 'cookies') {
    extraContent = `
      <div>
        <button
          type="button"
          data-open-cookie-prefs="true"
          data-testid="cookie-page-open-prefs"
          class="min-h-touch px-5 py-2.5 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:text-[#121417] text-sm font-semibold cursor-pointer"
        >${escapeHtml(l.openCookieModalBtn)}</button>
      </div>
      <section class="flex flex-col gap-3">
        <h2 class="m-0 font-reading text-xl font-semibold text-text">${escapeHtml(doc.tableTitle)}</h2>
        ${renderLegalTable(doc.tableCols, doc.rows)}
      </section>`;
  }

  return `${renderHead({
    lang: c.lang,
    title: doc.metaTitle,
    description: doc.metaDescription,
    canonical,
    itHref,
    enHref,
    ogLocale: c.meta.ogLocale,
    ogLocaleAlternate: c.meta.ogLocaleAlternate,
    ogImage: c.meta.ogImage,
    ogImageAlt: c.meta.ogImageAlt,
  })}
<body class="bg-paper text-text flex flex-col min-h-screen">
  ${renderNavbar(c, switchHref, false)}

  <main id="main-content" class="flex-grow max-w-4xl w-full mx-auto px-4 sidebar:px-6 py-10 sidebar:py-14">
    <div class="mb-4">
      <a href="${c.paths.home}" class="min-h-touch px-3 -ml-3 inline-flex items-center gap-2 rounded-lg text-sm font-semibold text-ink hover:bg-surface-muted no-underline">
        ← ${escapeHtml(l.backHome)}
      </a>
    </div>

    <article class="rounded-2xl border border-border bg-surface p-6 sidebar:p-10 shadow-card flex flex-col gap-6">
      <header class="flex flex-col gap-1.5 border-b border-divider pb-5">
        <h1 class="m-0 font-reading text-3xl sidebar:text-4xl font-semibold text-text">${escapeHtml(doc.title)}</h1>
        <span class="text-xs text-text-muted">${escapeHtml(l.lastUpdated)}</span>
      </header>

      <p class="m-0 text-base leading-relaxed text-text">${escapeHtml(doc.intro)}</p>

      ${doc.sections
        .map(
          (sec) => `
        <section class="flex flex-col gap-2">
          <h2 class="m-0 font-reading text-xl font-semibold text-text">${escapeHtml(sec.title)}</h2>
          <p class="m-0 text-sm sidebar:text-base leading-relaxed text-text-muted">${escapeHtml(sec.body)}</p>${
            Array.isArray(sec.links) && sec.links.length > 0
              ? `
          <div class="flex flex-wrap items-center gap-2 pt-1">
            ${sec.links
              .map((link) => {
                const isExternal = /^https?:\/\//i.test(link.href);
                const extraAttrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
                const arrow = isExternal ? ' <span aria-hidden="true">↗</span>' : '';
                return `<a href="${escapeHtml(link.href)}"${extraAttrs} class="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-ink no-underline inline-flex items-center gap-1.5 transition-colors">${escapeHtml(link.label)}${arrow}</a>`;
              })
              .join('\n            ')}
          </div>`
              : ''
          }
        </section>`
        )
        .join('')}

      ${extraContent}
    </article>
  </main>

  ${renderFooterAndCookieBanner(c, switchHref)}
</body>
</html>
`;
}

function renderGuidePage(locale, guideKey) {
  const c = LANDING_COPY[locale];
  const g = GUIDES_COPY[locale];
  const page = g.pages[guideKey];
  const itHref = GUIDES_COPY.it.pages[guideKey].path;
  const enHref = GUIDES_COPY.en.pages[guideKey].path;
  const switchHref = locale === 'it' ? enHref : itHref;
  const canonical = `https://ancora.study${page.path}`;
  const guideImageUrl = `https://ancora.study${page.visualImage}`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: page.h1,
      description: page.metaDescription,
      inLanguage: c.lang,
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': canonical,
      },
      image: [guideImageUrl],
      datePublished: page.datePublished,
      dateModified: page.dateModified,
      author: {
        '@type': 'Person',
        name: 'Marco Rocci',
        url: 'https://github.com/marcorocci',
      },
      publisher: ORGANIZATION_JSON_LD,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'Ancora Study',
      alternateName: 'Ancora',
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Web, iOS, Android, Windows, macOS, Linux',
      inLanguage: c.lang,
      url: `https://ancora.study${c.paths.home}`,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'EUR',
      },
      description: page.metaDescription,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: g.homeLabel,
          item: `https://ancora.study${c.paths.home}`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: page.breadcrumbLabel,
          item: canonical,
        },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: page.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ];

  return `${renderHead({
    lang: c.lang,
    title: page.metaTitle,
    description: page.metaDescription,
    canonical,
    itHref,
    enHref,
    ogType: 'article',
    ogLocale: c.meta.ogLocale,
    ogLocaleAlternate: c.meta.ogLocaleAlternate,
    ogImage: guideImageUrl,
    ogImageAlt: page.visualAlt,
    publishedTime: page.datePublished,
    modifiedTime: page.dateModified,
    jsonLd,
  })}
<body class="bg-paper text-text flex flex-col min-h-screen">
  ${renderNavbar(c, switchHref, false)}

  <main id="main-content" class="flex-grow">
    <!-- BREADCRUMB & HERO VERTICALE -->
    <section class="max-w-5xl mx-auto px-4 sidebar:px-6 pt-8 pb-12 sidebar:pt-12 sidebar:pb-16 flex flex-col gap-6">
      <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-xs sidebar:text-sm text-text-muted">
        <a href="${c.paths.home}" class="min-h-touch px-2 -ml-2 inline-flex items-center rounded-lg font-semibold text-ink hover:bg-surface-muted no-underline">${escapeHtml(g.homeLabel)}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page" class="text-text font-medium">${escapeHtml(page.breadcrumbLabel)}</span>
      </nav>

      <div class="flex flex-col gap-4 max-w-4xl">
        <span class="self-start px-3.5 py-1.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold tracking-wide">
          ${escapeHtml(page.eyebrow)}
        </span>

        <h1 class="m-0 font-reading text-3xl sidebar:text-5xl font-semibold leading-[1.15] tracking-tight text-text">
          ${escapeHtml(page.h1)}
        </h1>

        <p class="m-0 text-base sidebar:text-lg leading-relaxed text-text-muted">
          ${escapeHtml(page.lead)}
        </p>

        <p class="m-0 text-xs font-medium text-text-muted">
          ${escapeHtml(g.authorByline)}
        </p>

        <div class="flex flex-wrap items-center gap-3 pt-1">
          <a
            href="${defaultAppUrl}/register"
            data-app-path="/register"
            data-testid="guide-register-cta"
            class="min-h-touch px-6 py-3 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-base font-semibold no-underline shadow-raised transition-colors inline-flex items-center gap-2"
          >${escapeHtml(g.ctaPrimary)} <span aria-hidden="true">→</span></a>

          <a
            href="${c.paths.home}#workspace-demo"
            class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-sm sidebar:text-base font-semibold text-text no-underline transition-colors inline-flex items-center gap-2"
          >${escapeHtml(g.ctaSecondary)}</a>
        </div>
      </div>

      <!-- SCHEMA VISIVO DEDICATO ALLA GUIDA -->
      <figure class="m-0 flex flex-col gap-2.5">
        <img
          src="${page.visualImage}"
          alt="${escapeHtml(page.visualAlt)}"
          width="1200"
          height="630"
          loading="eager"
          decoding="async"
          data-testid="guide-hero-visual"
          class="w-full h-auto rounded-2xl border border-border shadow-card"
        />
        <figcaption class="text-xs sidebar:text-sm text-text-muted leading-relaxed">
          ${escapeHtml(page.visualCaption)}
        </figcaption>
      </figure>

      <!-- BOX IN SINTESI -->
      <div class="rounded-2xl border border-border bg-surface p-5 sidebar:p-6 shadow-card flex flex-col gap-3">
        <h2 class="m-0 text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(g.summaryHeading)}</h2>
        <ul class="m-0 pl-0 list-none grid grid-cols-1 desktop:grid-cols-3 gap-4">
          ${page.summaryPoints
            .map(
              (pt) =>
                `<li class="text-sm text-text leading-relaxed flex items-start gap-2"><span class="text-success font-bold shrink-0" aria-hidden="true">✓</span><span>${escapeHtml(pt)}</span></li>`
            )
            .join('')}
        </ul>
      </div>
    </section>

    <!-- TABELLA COMPARATIVA TRASPARENTE -->
    <section class="border-t border-divider bg-surface py-14 sidebar:py-20">
      <div class="max-w-5xl mx-auto px-4 sidebar:px-6 flex flex-col gap-6">
        <div class="max-w-3xl flex flex-col gap-2">
          <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text leading-tight">${escapeHtml(page.comparison.title)}</h2>
          <p class="m-0 text-sm sidebar:text-base text-text-muted leading-relaxed">${escapeHtml(page.comparison.subtitle)}</p>
        </div>

        ${renderLegalTable(page.comparison.columns, page.comparison.rows)}
      </div>
    </section>

    <!-- SEZIONI DI APPROFONDIMENTO -->
    <section class="border-t border-divider bg-paper py-14 sidebar:py-20">
      <div class="max-w-5xl mx-auto px-4 sidebar:px-6 flex flex-col gap-8">
        ${page.sections
          .map(
            (sec) => `
        <article class="rounded-2xl border border-border bg-surface p-6 sidebar:p-8 shadow-card flex flex-col gap-4">
          <h2 class="m-0 font-reading text-xl sidebar:text-2xl font-semibold text-text leading-snug">${escapeHtml(sec.title)}</h2>
          <p class="m-0 text-sm sidebar:text-base leading-relaxed text-text-muted">${escapeHtml(sec.body)}</p>
          <ul class="m-0 pl-0 list-none flex flex-col gap-2.5 pt-1">
            ${sec.bullets
              .map(
                (b) =>
                  `<li class="text-sm text-text leading-relaxed flex items-start gap-2.5"><span class="text-success font-bold shrink-0" aria-hidden="true">✓</span><span>${escapeHtml(b)}</span></li>`
              )
              .join('')}
          </ul>
        </article>`
          )
          .join('')}
      </div>
    </section>

    <!-- FAQ VERTICALE -->
    <section class="border-t border-divider bg-surface py-14 sidebar:py-20">
      <div class="max-w-3xl mx-auto px-4 sidebar:px-6 flex flex-col gap-6">
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(g.faqEyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text">${escapeHtml(page.breadcrumbLabel)}</h2>
        </div>

        <div class="flex flex-col gap-3">
          ${page.faq
            .map(
              (item) => `
          <details class="rounded-xl border border-border bg-paper overflow-hidden">
            <summary class="min-h-touch px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer text-sm sidebar:text-base font-semibold text-text">
              <span>${escapeHtml(item.q)}</span>
              <span class="faq-chevron text-text-muted transition-transform shrink-0" aria-hidden="true">▾</span>
            </summary>
            <div class="px-5 pb-4 text-sm text-text-muted leading-relaxed border-t border-divider pt-3">
              ${escapeHtml(item.a)}
            </div>
          </details>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- GUIDE CORRELATE + CTA FINALE -->
    <section class="border-t border-divider bg-paper py-14 sidebar:py-20">
      <div class="max-w-5xl mx-auto px-4 sidebar:px-6 flex flex-col gap-10">${
        page.toolCta
          ? `
        <div class="rounded-2xl border-2 border-ink bg-surface p-6 sidebar:p-7 shadow-card flex flex-col desktop:flex-row desktop:items-center desktop:justify-between gap-5">
          <div class="flex flex-col gap-2 max-w-2xl">
            <span class="self-start px-2.5 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(page.toolCta.badge)}</span>
            <h2 class="m-0 font-reading text-xl sidebar:text-2xl font-semibold text-text leading-snug">${escapeHtml(page.toolCta.title)}</h2>
            <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(page.toolCta.body)}</p>
          </div>
          <a
            href="${page.toolCta.href}"
            data-testid="guide-tool-cta"
            class="min-h-touch px-5 py-3 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold no-underline inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
          >${escapeHtml(page.toolCta.buttonLabel)} <span aria-hidden="true">→</span></a>
        </div>`
          : ''
      }
        <div class="flex flex-col gap-5">
          <h2 class="m-0 font-reading text-xl sidebar:text-2xl font-semibold text-text">${escapeHtml(g.relatedHeading)}</h2>
          <div class="grid grid-cols-1 sidebar:grid-cols-2 gap-5">
            ${page.relatedKeys
              .map((relKey) => {
                const rel = g.pages[relKey];
                return `
            <article class="rounded-2xl border border-border bg-surface p-6 shadow-card flex flex-col justify-between gap-3">
              <div class="flex flex-col gap-2">
                <span class="self-start px-2.5 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(rel.cardTag)}</span>
                <h3 class="m-0 font-reading text-lg font-semibold text-text leading-snug">${escapeHtml(rel.cardTitle)}</h3>
                <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(rel.cardDesc)}</p>
              </div>
              <a
                href="${rel.path}"
                class="min-h-touch self-start inline-flex items-center gap-1.5 text-sm font-semibold text-ink hover:underline no-underline"
              >${escapeHtml(c.guidesSection.readMore)} <span aria-hidden="true">→</span></a>
            </article>`;
              })
              .join('')}
          </div>
        </div>

        <div class="rounded-2xl border border-border-strong bg-surface p-7 sidebar:p-10 text-center flex flex-col items-center gap-4 shadow-card">
          <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text max-w-2xl">${escapeHtml(g.finalCtaTitle)}</h2>
          <p class="m-0 text-sm sidebar:text-base text-text-muted max-w-xl">${escapeHtml(g.finalCtaSubtitle)}</p>
          <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
            <a
              href="${defaultAppUrl}/register"
              data-app-path="/register"
              class="min-h-touch px-6 py-3 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-base font-semibold no-underline inline-flex items-center"
            >${escapeHtml(g.finalCtaButton)} →</a>
            <a
              href="${c.paths.home}"
              class="min-h-touch px-5 py-3 rounded-xl border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-text no-underline inline-flex items-center"
            >← ${escapeHtml(g.backHome)}</a>
          </div>
        </div>
      </div>
    </section>
  </main>

  ${renderFooterAndCookieBanner(c, switchHref)}
</body>
</html>
`;
}

function renderExamCalculatorPage(locale) {
  const c = LANDING_COPY[locale];
  const t = TOOLS_COPY[locale].examCalculator;
  const itHref = TOOLS_COPY.it.examCalculator.path;
  const enHref = TOOLS_COPY.en.examCalculator.path;
  const switchHref = locale === 'it' ? enHref : itHref;
  const canonical = `https://ancora.study${t.path}`;
  const visualUrl = `https://ancora.study${t.visualImage}`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: t.h1,
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Any',
      browserRequirements: 'Requires JavaScript',
      isAccessibleForFree: true,
      inLanguage: c.lang,
      url: canonical,
      image: visualUrl,
      description: t.metaDescription,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'EUR',
      },
      publisher: ORGANIZATION_JSON_LD,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: t.homeLabel,
          item: `https://ancora.study${c.paths.home}`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: t.breadcrumbLabel,
          item: canonical,
        },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: t.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ];

  const daysPerWeekOptions = [1, 2, 3, 4, 5, 6, 7]
    .map(
      (n) =>
        `<option value="${n}"${n === 5 ? ' selected' : ''}>${n} ${escapeHtml(t.runtime.perWeekSuffix)}</option>`
    )
    .join('');

  const bufferOptions = [0, 2, 3, 4, 5, 7, 10, 14]
    .map(
      (n) =>
        `<option value="${n}"${n === 4 ? ' selected' : ''}>${n} ${escapeHtml(t.runtime.daysUnit)}</option>`
    )
    .join('');

  return `${renderHead({
    lang: c.lang,
    title: t.metaTitle,
    description: t.metaDescription,
    canonical,
    itHref,
    enHref,
    ogType: 'website',
    ogLocale: c.meta.ogLocale,
    ogLocaleAlternate: c.meta.ogLocaleAlternate,
    ogImage: visualUrl,
    ogImageAlt: t.visualAlt,
    jsonLd,
    extraScripts: ['/src/examCalculator.ts'],
  })}
<body class="bg-paper text-text flex flex-col min-h-screen">
  ${renderNavbar(c, switchHref, false)}

  <main id="main-content" class="flex-grow">
    <!-- BREADCRUMB & HERO -->
    <section data-print-hide class="max-w-5xl mx-auto px-4 sidebar:px-6 pt-8 pb-8 sidebar:pt-12 sidebar:pb-10 flex flex-col gap-5">
      <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-xs sidebar:text-sm text-text-muted">
        <a href="${c.paths.home}" class="min-h-touch px-2 -ml-2 inline-flex items-center rounded-lg font-semibold text-ink hover:bg-surface-muted no-underline">${escapeHtml(t.homeLabel)}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page" class="text-text font-medium">${escapeHtml(t.breadcrumbLabel)}</span>
      </nav>

      <div class="flex flex-col gap-3 max-w-4xl">
        <span class="self-start px-3.5 py-1.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold tracking-wide">
          ${escapeHtml(t.eyebrow)}
        </span>

        <h1 class="m-0 font-reading text-3xl sidebar:text-5xl font-semibold leading-[1.15] tracking-tight text-text">
          ${escapeHtml(t.h1)}
        </h1>

        <p class="m-0 text-base sidebar:text-lg leading-relaxed text-text-muted">
          ${escapeHtml(t.lead)}
        </p>
      </div>
    </section>

    <!-- CALCOLATORE INTERATTIVO (100% CLIENT-SIDE) -->
    <section id="exam-calculator-app" class="max-w-6xl mx-auto px-4 sidebar:px-6 pb-14 sidebar:pb-20">
      <script id="exam-calc-i18n" type="application/json">${serializeJsonForScript(t.runtime)}</script>

      <noscript>
        <div class="mb-6 rounded-xl border-2 border-danger bg-surface p-4 text-sm font-medium text-danger">
          ${escapeHtml(t.noscriptNotice)}
        </div>
      </noscript>

      <!-- Scenari rapidi -->
      <div data-print-hide class="mb-5 flex flex-wrap items-center gap-2">
        <span class="text-xs font-semibold text-text-muted mr-1">${escapeHtml(t.presetsLabel)}</span>
        ${t.presets
          .map(
            (p) => `
        <button
          type="button"
          data-calc-preset="${escapeHtml(p.id)}"
          data-testid="calc-preset-${escapeHtml(p.id)}"
          data-preset-name="${escapeHtml(p.examName)}"
          data-preset-unit="${escapeHtml(p.unit)}"
          data-preset-total="${p.total}"
          data-preset-completed="${p.completed}"
          data-preset-days="${p.daysFromToday}"
          data-preset-dpw="${p.daysPerWeek}"
          data-preset-buffer="${p.bufferDays}"
          class="min-h-touch px-3.5 py-2 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-xs font-semibold text-text cursor-pointer transition-colors"
        >${escapeHtml(p.label)}</button>`
          )
          .join('')}
      </div>

      <div class="grid grid-cols-1 desktop:grid-cols-12 gap-6 items-start">
        <!-- COLONNA SINISTRA: FORM INPUT -->
        <form data-print-hide id="calc-form" novalidate class="desktop:col-span-5 rounded-2xl border border-border-strong bg-surface p-5 sidebar:p-6 shadow-card flex flex-col gap-4">
          <h2 class="m-0 font-reading text-xl font-semibold text-text">${escapeHtml(t.formTitle)}</h2>

          <div class="flex flex-col gap-1.5">
            <label for="calc-exam-name" class="text-xs font-semibold text-text">${escapeHtml(t.examNameLabel)}</label>
            <input
              id="calc-exam-name"
              data-testid="calc-exam-name"
              type="text"
              maxlength="120"
              autocomplete="off"
              placeholder="${escapeHtml(t.examNamePlaceholder)}"
              class="min-h-touch w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text placeholder:text-text-muted"
            />
          </div>

          <fieldset class="m-0 p-0 border-0 flex flex-col gap-1.5">
            <legend class="text-xs font-semibold text-text mb-1.5">${escapeHtml(t.unitLabel)}</legend>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-calc-unit="pages"
                data-testid="calc-unit-pages"
                aria-pressed="true"
                class="min-h-touch px-3 py-2.5 rounded-xl border text-sm font-semibold cursor-pointer bg-[#1F3A5F] text-white border-[#1F3A5F] dark:bg-[#8FB3E0] dark:text-[#121417] dark:border-[#8FB3E0] transition-colors"
              >${escapeHtml(t.unitPages)}</button>
              <button
                type="button"
                data-calc-unit="chapters"
                data-testid="calc-unit-chapters"
                aria-pressed="false"
                class="min-h-touch px-3 py-2.5 rounded-xl border text-sm font-semibold cursor-pointer bg-surface text-text border-border-strong hover:bg-surface-muted transition-colors"
              >${escapeHtml(t.unitChapters)}</button>
            </div>
          </fieldset>

          <div class="grid grid-cols-1 sidebar:grid-cols-2 gap-3">
            <div class="flex flex-col gap-1.5">
              <label id="calc-total-label" for="calc-total-units" class="text-xs font-semibold text-text">${escapeHtml(t.totalLabelPages)}</label>
              <input
                id="calc-total-units"
                data-testid="calc-total-units"
                type="number"
                inputmode="numeric"
                min="1"
                max="5000"
                step="1"
                value="220"
                class="min-h-touch w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text"
              />
            </div>

            <div class="flex flex-col gap-1.5">
              <label id="calc-completed-label" for="calc-completed-units" class="text-xs font-semibold text-text">${escapeHtml(t.completedLabelPages)}</label>
              <input
                id="calc-completed-units"
                data-testid="calc-completed-units"
                type="number"
                inputmode="numeric"
                min="0"
                max="5000"
                step="1"
                value="0"
                class="min-h-touch w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text"
              />
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="calc-exam-date" class="text-xs font-semibold text-text">${escapeHtml(t.examDateLabel)}</label>
            <input
              id="calc-exam-date"
              data-testid="calc-exam-date"
              type="date"
              class="min-h-touch w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text"
            />
          </div>

          <div class="grid grid-cols-1 sidebar:grid-cols-2 gap-3">
            <div class="flex flex-col gap-1.5">
              <label for="calc-days-per-week" class="text-xs font-semibold text-text">${escapeHtml(t.daysPerWeekLabel)}</label>
              <select
                id="calc-days-per-week"
                data-testid="calc-days-per-week"
                class="min-h-touch w-full min-w-0 px-3 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text cursor-pointer"
              >${daysPerWeekOptions}</select>
            </div>

            <div class="flex flex-col gap-1.5">
              <label for="calc-buffer-days" class="text-xs font-semibold text-text">${escapeHtml(t.bufferDaysLabel)}</label>
              <select
                id="calc-buffer-days"
                data-testid="calc-buffer-days"
                class="min-h-touch w-full min-w-0 px-3 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text cursor-pointer"
              >${bufferOptions}</select>
            </div>
          </div>

          <div class="pt-1">
            <button
              type="button"
              id="calc-reset-btn"
              data-testid="calc-reset-btn"
              class="min-h-touch px-4 py-2 rounded-xl border border-border bg-paper hover:bg-surface-muted text-xs font-semibold text-text-muted hover:text-text cursor-pointer transition-colors"
            >${escapeHtml(t.resetBtn)}</button>
          </div>
        </form>

        <!-- COLONNA DESTRA: RISULTATI LIVE, 3 FASI, TABELLA & EXPORT -->
        <div class="desktop:col-span-7 flex flex-col gap-5 min-w-0">
          <!-- Errori validazione -->
          <div
            id="calc-error-box"
            data-testid="calc-error-box"
            role="alert"
            hidden
            class="rounded-2xl border-2 border-danger bg-surface p-5 text-sm text-danger"
          >
            <ul id="calc-error-list" class="m-0 pl-5 flex flex-col gap-1.5 font-medium"></ul>
          </div>

          <!-- Scheda Piano Stampabile -->
          <div id="calc-results-wrap" data-testid="calc-results-wrap" class="rounded-2xl border border-border-strong bg-surface p-5 sidebar:p-7 shadow-card flex flex-col gap-6">
            <div class="flex flex-col gap-3 border-b border-divider pb-5">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-col gap-1 min-w-0">
                  <h2 id="calc-plan-heading" data-testid="calc-plan-heading" class="m-0 font-reading text-2xl font-semibold text-text break-words">${escapeHtml(t.resultsTitle)}</h2>
                  <p id="calc-plan-subtitle" data-testid="calc-plan-subtitle" class="m-0 text-sm text-text-muted"></p>
                </div>
                <span id="calc-workload-badge" data-testid="calc-workload-badge" class="self-start px-3 py-1 rounded-full text-xs font-semibold border bg-surface border-border-strong text-success"></span>
              </div>

              <div
                id="calc-notice-box"
                data-testid="calc-notice-box"
                role="status"
                hidden
                class="rounded-xl border border-border bg-amber-tint px-3.5 py-2.5 text-xs font-medium text-amber-text leading-relaxed"
              ></div>

              <!-- Azioni Export & Stampa -->
              <div data-print-hide class="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  id="calc-copy-md"
                  data-testid="calc-copy-md"
                  class="min-h-touch px-4 py-2 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-xs sidebar:text-sm font-semibold cursor-pointer transition-colors"
                >${escapeHtml(t.copyMdBtn)}</button>

                <button
                  type="button"
                  id="calc-download-md"
                  data-testid="calc-download-md"
                  class="min-h-touch px-4 py-2 rounded-xl border border-border-strong bg-paper hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-text cursor-pointer transition-colors"
                >${escapeHtml(t.downloadMdBtn)}</button>

                <button
                  type="button"
                  id="calc-print-pdf"
                  data-testid="calc-print-pdf"
                  class="min-h-touch px-4 py-2 rounded-xl border border-border-strong bg-paper hover:bg-surface-muted text-xs sidebar:text-sm font-semibold text-text cursor-pointer transition-colors"
                >${escapeHtml(t.printPdfBtn)}</button>
              </div>

              <div
                id="calc-action-status"
                data-testid="calc-action-status"
                role="status"
                aria-live="polite"
                hidden
                class="rounded-xl border border-ink bg-ink-tint px-3.5 py-2 text-xs font-semibold text-text"
              ></div>
            </div>

            <!-- 4 KPI -->
            <div class="grid grid-cols-2 sidebar:grid-cols-4 gap-3">
              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-1">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiPaceTitle)}</span>
                <span id="calc-kpi-pace-value" data-testid="calc-kpi-pace-value" class="font-reading text-xl font-semibold text-ink"></span>
                <span id="calc-kpi-pace-meta" class="text-[11px] text-text-muted"></span>
              </div>

              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-1">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiStudyDaysTitle)}</span>
                <span id="calc-kpi-days-value" data-testid="calc-kpi-days-value" class="font-reading text-xl font-semibold text-text"></span>
                <span id="calc-kpi-days-meta" class="text-[11px] text-text-muted"></span>
              </div>

              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-1">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiRemainingTitle)}</span>
                <span id="calc-kpi-remaining-value" data-testid="calc-kpi-remaining-value" class="font-reading text-xl font-semibold text-text"></span>
                <span id="calc-kpi-remaining-meta" class="text-[11px] text-text-muted"></span>
              </div>

              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-1">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiEffortTitle)}</span>
                <span id="calc-kpi-effort-value" data-testid="calc-kpi-effort-value" class="font-reading text-xl font-semibold text-text"></span>
                <span id="calc-kpi-effort-meta" class="text-[11px] text-text-muted"></span>
              </div>
            </div>

            <!-- Ripartizione in 3 fasi -->
            <div class="flex flex-col gap-3">
              <h3 class="m-0 font-reading text-lg font-semibold text-text">${escapeHtml(t.phasesTitle)}</h3>
              <div id="calc-phases-list" data-testid="calc-phases-list" class="flex flex-col gap-2.5"></div>
            </div>

            <!-- Tabella calendario settimanale -->
            <div class="flex flex-col gap-3">
              <h3 class="m-0 font-reading text-lg font-semibold text-text">${escapeHtml(t.scheduleTitle)}</h3>
              <div
                role="region"
                aria-label="${escapeHtml(t.scheduleRegionAria)}"
                tabindex="0"
                data-print-expand
                class="overflow-x-auto border border-border rounded-xl"
              >
                <table class="w-full border-collapse text-xs sidebar:text-sm">
                  <thead>
                    <tr class="border-b border-divider bg-surface-muted text-[11px] uppercase text-text-muted">
                      ${t.tableCols.map((col) => `<th scope="col" class="p-2.5 sidebar:p-3 text-left font-semibold whitespace-nowrap">${escapeHtml(col)}</th>`).join('')}
                    </tr>
                  </thead>
                  <tbody id="calc-weeks-tbody" data-testid="calc-weeks-tbody"></tbody>
                </table>
              </div>
            </div>

            <p class="m-0 text-xs text-text-muted leading-relaxed">${escapeHtml(t.heuristicNote)}</p>
          </div>

          <!-- CTA NATURALE VERSO ANCORA STUDY -->
          <div data-print-hide class="rounded-2xl border-2 border-ink bg-surface p-6 shadow-card flex flex-col gap-3.5">
            <span class="self-start px-3 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(t.ctaBox.eyebrow)}</span>
            <h2 class="m-0 font-reading text-xl sidebar:text-2xl font-semibold text-text leading-snug">${escapeHtml(t.ctaBox.title)}</h2>
            <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(t.ctaBox.body)}</p>
            <div class="flex flex-wrap items-center gap-2.5 pt-1">
              <a
                href="${defaultAppUrl}/demo?lang=${c.lang}"
                data-app-path="/demo?lang=${c.lang}"
                data-testid="calc-demo-cta"
                class="min-h-touch px-5 py-2.5 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold no-underline inline-flex items-center gap-2 transition-colors"
              >${escapeHtml(t.ctaBox.primaryBtn)} <span aria-hidden="true">→</span></a>
              <a
                href="${t.ctaBox.secondaryHref}"
                data-testid="calc-guide-link"
                class="min-h-touch px-4 py-2.5 rounded-xl border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center gap-1.5 transition-colors"
              >${escapeHtml(t.ctaBox.secondaryBtn)} <span aria-hidden="true">→</span></a>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- CONSIGLI PRATICI DI METODO -->
    <section data-print-hide class="border-t border-divider bg-surface py-14 sidebar:py-20">
      <div class="max-w-5xl mx-auto px-4 sidebar:px-6 flex flex-col gap-8">
        <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text leading-tight">${escapeHtml(t.howItWorks.title)}</h2>
        <div class="grid grid-cols-1 desktop:grid-cols-3 gap-5">
          ${t.howItWorks.cards
            .map(
              (card) => `
          <article class="rounded-2xl border border-border bg-paper p-6 flex flex-col gap-2.5">
            <h3 class="m-0 font-reading text-lg font-semibold text-text leading-snug">${escapeHtml(card.title)}</h3>
            <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(card.body)}</p>
          </article>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- FAQ -->
    <section data-print-hide class="border-t border-divider bg-paper py-14 sidebar:py-20">
      <div class="max-w-3xl mx-auto px-4 sidebar:px-6 flex flex-col gap-6">
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(t.faqEyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text">${escapeHtml(t.faqTitle)}</h2>
        </div>

        <div class="flex flex-col gap-3">
          ${t.faq
            .map(
              (item) => `
          <details class="rounded-xl border border-border bg-surface overflow-hidden">
            <summary class="min-h-touch px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer text-sm sidebar:text-base font-semibold text-text">
              <span>${escapeHtml(item.q)}</span>
              <span class="faq-chevron text-text-muted transition-transform shrink-0" aria-hidden="true">▾</span>
            </summary>
            <div class="px-5 pb-4 text-sm text-text-muted leading-relaxed border-t border-divider pt-3">
              ${escapeHtml(item.a)}
            </div>
          </details>`
            )
            .join('')}
        </div>
      </div>
    </section>
  </main>

  ${renderFooterAndCookieBanner(c, switchHref)}
</body>
</html>
`;
}

function renderAnkiConverterPage(locale) {
  const c = LANDING_COPY[locale];
  const t = TOOLS_COPY[locale].ankiConverter;
  const itHref = TOOLS_COPY.it.ankiConverter.path;
  const enHref = TOOLS_COPY.en.ankiConverter.path;
  const switchHref = locale === 'it' ? enHref : itHref;
  const canonical = `https://ancora.study${t.path}`;
  const visualUrl = `https://ancora.study${t.visualImage}`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: t.h1,
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Any',
      browserRequirements: 'Requires JavaScript',
      isAccessibleForFree: true,
      inLanguage: c.lang,
      url: canonical,
      image: visualUrl,
      description: t.metaDescription,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'EUR',
      },
      publisher: ORGANIZATION_JSON_LD,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: t.homeLabel,
          item: `https://ancora.study${c.paths.home}`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: t.breadcrumbLabel,
          item: canonical,
        },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: t.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ];

  return `${renderHead({
    lang: c.lang,
    title: t.metaTitle,
    description: t.metaDescription,
    canonical,
    itHref,
    enHref,
    ogType: 'website',
    ogLocale: c.meta.ogLocale,
    ogLocaleAlternate: c.meta.ogLocaleAlternate,
    ogImage: visualUrl,
    ogImageAlt: t.visualAlt,
    jsonLd,
    extraScripts: ['/src/ankiConverter.ts'],
  })}
<body class="bg-paper text-text flex flex-col min-h-screen">
  ${renderNavbar(c, switchHref, false)}

  <main id="main-content" class="flex-grow">
    <!-- BREADCRUMB & HERO -->
    <section class="max-w-5xl mx-auto px-4 sidebar:px-6 pt-8 pb-8 sidebar:pt-12 sidebar:pb-10 flex flex-col gap-5">
      <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-xs sidebar:text-sm text-text-muted">
        <a href="${c.paths.home}" class="min-h-touch px-2 -ml-2 inline-flex items-center rounded-lg font-semibold text-ink hover:bg-surface-muted no-underline">${escapeHtml(t.homeLabel)}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page" class="text-text font-medium">${escapeHtml(t.breadcrumbLabel)}</span>
      </nav>

      <div class="flex flex-col gap-3 max-w-4xl">
        <span class="self-start px-3.5 py-1.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold tracking-wide">
          ${escapeHtml(t.eyebrow)}
        </span>

        <h1 class="m-0 font-reading text-3xl sidebar:text-5xl font-semibold leading-[1.15] tracking-tight text-text">
          ${escapeHtml(t.h1)}
        </h1>

        <p class="m-0 text-base sidebar:text-lg leading-relaxed text-text-muted">
          ${escapeHtml(t.lead)}
        </p>
      </div>
    </section>

    <!-- CONVERTITORE INTERATTIVO 100% BROWSER -->
    <section id="anki-converter-app" class="max-w-6xl mx-auto px-4 sidebar:px-6 pb-14 sidebar:pb-20">
      <script id="anki-conv-i18n" type="application/json">${serializeJsonForScript(t.runtime)}</script>

      <noscript>
        <div class="mb-6 rounded-xl border-2 border-danger bg-surface p-4 text-sm font-medium text-danger">
          ${escapeHtml(t.noscriptNotice)}
        </div>
      </noscript>

      <!-- Esempi rapidi -->
      <div class="mb-5 flex flex-wrap items-center gap-2">
        <span class="text-xs font-semibold text-text-muted mr-1">${escapeHtml(t.presetsLabel)}</span>
        ${t.presetButtons
          .map(
            (p) => `
        <button
          type="button"
          data-anki-preset="${escapeHtml(p.id)}"
          data-testid="anki-preset-${escapeHtml(p.id)}"
          class="min-h-touch px-3.5 py-2 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-xs font-semibold text-text cursor-pointer transition-colors"
        >${escapeHtml(p.label)}</button>`
          )
          .join('')}
      </div>

      <div class="grid grid-cols-1 desktop:grid-cols-12 gap-6 items-start">
        <!-- COLONNA SINISTRA: INPUT, UPLOAD & OPZIONI -->
        <div class="desktop:col-span-5 min-w-0 rounded-2xl border border-border-strong bg-surface p-5 sidebar:p-6 shadow-card flex flex-col gap-4">
          <div class="grid grid-cols-1 sidebar:grid-cols-2 desktop:grid-cols-1 gap-3">
            <div class="flex flex-col gap-1.5">
              <label for="anki-deck-name" class="text-xs font-semibold text-text">${escapeHtml(t.deckLabel)}</label>
              <input
                id="anki-deck-name"
                data-testid="anki-deck-name"
                type="text"
                maxlength="120"
                autocomplete="off"
                placeholder="${escapeHtml(t.deckPlaceholder)}"
                class="min-h-touch w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text placeholder:text-text-muted"
              />
            </div>

            <div class="flex flex-col gap-1.5">
              <label for="anki-global-tags" class="text-xs font-semibold text-text">${escapeHtml(t.globalTagsLabel)}</label>
              <input
                id="anki-global-tags"
                data-testid="anki-global-tags"
                type="text"
                maxlength="180"
                autocomplete="off"
                placeholder="${escapeHtml(t.globalTagsPlaceholder)}"
                class="min-h-touch w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-border-strong bg-paper text-sm text-text placeholder:text-text-muted"
              />
            </div>
          </div>

          <fieldset class="m-0 p-0 border-0 flex flex-col gap-1.5">
            <legend class="text-xs font-semibold text-text mb-1.5">${escapeHtml(t.modeLabel)}</legend>
            <div class="grid grid-cols-3 gap-2">
              <button
                type="button"
                data-anki-mode="auto"
                data-testid="anki-mode-auto"
                aria-pressed="true"
                class="min-h-touch px-2.5 py-2 rounded-xl border text-xs sidebar:text-sm font-semibold cursor-pointer bg-[#1F3A5F] text-white border-[#1F3A5F] dark:bg-[#8FB3E0] dark:text-[#121417] dark:border-[#8FB3E0] transition-colors"
              >${escapeHtml(t.modeAuto)}</button>
              <button
                type="button"
                data-anki-mode="markdown"
                data-testid="anki-mode-markdown"
                aria-pressed="false"
                class="min-h-touch px-2.5 py-2 rounded-xl border text-xs sidebar:text-sm font-semibold cursor-pointer bg-surface text-text border-border-strong hover:bg-surface-muted transition-colors"
              >${escapeHtml(t.modeMarkdown)}</button>
              <button
                type="button"
                data-anki-mode="csv"
                data-testid="anki-mode-csv"
                aria-pressed="false"
                class="min-h-touch px-2.5 py-2 rounded-xl border text-xs sidebar:text-sm font-semibold cursor-pointer bg-surface text-text border-border-strong hover:bg-surface-muted transition-colors"
              >${escapeHtml(t.modeCsv)}</button>
            </div>
          </fieldset>

          <!-- Opzioni CSV (visibili quando CSV/TSV è attivo o rilevato) -->
          <div id="anki-csv-options" data-testid="anki-csv-options" hidden class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-3">
            <div class="flex flex-col gap-1.5">
              <label for="anki-csv-delimiter" class="text-xs font-semibold text-text">${escapeHtml(t.delimiterLabel)}</label>
              <select
                id="anki-csv-delimiter"
                data-testid="anki-csv-delimiter"
                class="min-h-touch w-full min-w-0 px-3 py-2 rounded-xl border border-border-strong bg-surface text-sm text-text cursor-pointer"
              >
                <option value="auto" selected>${escapeHtml(t.delimAuto)}</option>
                <option value=",">${escapeHtml(t.delimComma)}</option>
                <option value=";">${escapeHtml(t.delimSemicolon)}</option>
                <option value="&#9;">${escapeHtml(t.delimTab)}</option>
              </select>
            </div>

            <label for="anki-has-header" class="flex items-center justify-between gap-3 cursor-pointer">
              <span class="text-xs font-medium text-text leading-snug">${escapeHtml(t.hasHeaderLabel)}</span>
              <span class="min-h-touch min-w-touch inline-flex items-center justify-center shrink-0">
                <input
                  id="anki-has-header"
                  data-testid="anki-has-header"
                  type="checkbox"
                  checked
                  class="w-5 h-5 accent-[#1F3A5F] cursor-pointer"
                />
              </span>
            </label>
          </div>

          <!-- Upload locale / Drag & Drop (input file sr-only fuori dal button per WCAG) -->
          <div
            id="anki-drop-zone"
            class="rounded-xl border-2 border-dashed border-border-strong bg-paper p-4 flex flex-col gap-2.5 transition-colors"
          >
            <div class="text-xs font-semibold text-text">${escapeHtml(t.dropTitle)}</div>
            <p class="m-0 text-xs text-text-muted leading-relaxed">${escapeHtml(t.dropHint)}</p>
            <input
              id="anki-file-input"
              data-testid="anki-file-input"
              type="file"
              accept=".md,.markdown,.txt,.csv,.tsv"
              tabindex="-1"
              aria-hidden="true"
              class="sr-only"
            />
            <div>
              <button
                type="button"
                id="anki-file-trigger"
                data-testid="anki-file-trigger"
                class="min-h-touch px-4 py-2 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-xs font-semibold text-ink cursor-pointer transition-colors"
              >${escapeHtml(t.chooseFileBtn)}</button>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <label for="anki-source-input" class="text-xs font-semibold text-text">${escapeHtml(t.sourceLabel)}</label>
              <button
                type="button"
                id="anki-clear-btn"
                data-testid="anki-clear-btn"
                class="min-h-touch px-3 rounded-lg border border-border bg-paper hover:bg-surface-muted text-xs font-semibold text-text-muted hover:text-text cursor-pointer transition-colors"
              >${escapeHtml(t.clearBtn)}</button>
            </div>
            <textarea
              id="anki-source-input"
              data-testid="anki-source-input"
              rows="9"
              spellcheck="false"
              placeholder="${escapeHtml(t.sourcePlaceholder)}"
              class="w-full min-w-0 p-3.5 rounded-xl border border-border-strong bg-paper text-xs sidebar:text-sm font-mono leading-relaxed text-text placeholder:text-text-muted resize-y"
            ></textarea>
          </div>
        </div>

        <!-- COLONNA DESTRA: ANTEPRIMA LIVE & EXPORT .APKG / .TSV -->
        <div class="desktop:col-span-7 min-w-0 flex flex-col gap-5">
          <div
            id="anki-error-box"
            data-testid="anki-error-box"
            role="alert"
            hidden
            class="rounded-2xl border-2 border-danger bg-surface p-4 text-sm font-medium text-danger"
          ></div>

          <div class="rounded-2xl border border-border-strong bg-surface p-5 sidebar:p-7 shadow-card flex flex-col gap-5">
            <div class="flex flex-col gap-3 border-b border-divider pb-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="m-0 font-reading text-2xl font-semibold text-text">${escapeHtml(t.previewTitle)}</h2>
                <span id="anki-detected-pill" data-testid="anki-detected-pill" class="px-3 py-1 rounded-full bg-surface-muted border border-border text-xs font-semibold text-ink"></span>
              </div>

              <div class="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  id="anki-download-apkg"
                  data-testid="anki-download-apkg"
                  class="min-h-touch px-5 py-2.5 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold cursor-pointer shadow-raised transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >${escapeHtml(t.downloadApkgBtn)}</button>

                <button
                  type="button"
                  id="anki-download-tsv"
                  data-testid="anki-download-tsv"
                  class="min-h-touch px-4 py-2.5 rounded-xl border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-text cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >${escapeHtml(t.downloadTsvBtn)}</button>
              </div>

              <div
                id="anki-action-status"
                data-testid="anki-action-status"
                role="status"
                aria-live="polite"
                hidden
                class="rounded-xl border border-ink bg-ink-tint px-3.5 py-2 text-xs font-semibold text-text"
              ></div>
            </div>

            <!-- 4 KPI -->
            <div class="grid grid-cols-2 sidebar:grid-cols-4 gap-3">
              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-0.5">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiNotesTitle)}</span>
                <span id="anki-kpi-notes" data-testid="anki-kpi-notes" class="font-reading text-2xl font-semibold text-ink">0</span>
              </div>
              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-0.5">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiCardsTitle)}</span>
                <span id="anki-kpi-cards" data-testid="anki-kpi-cards" class="font-reading text-2xl font-semibold text-text">0</span>
              </div>
              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-0.5">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiBasicTitle)}</span>
                <span id="anki-kpi-basic" data-testid="anki-kpi-basic" class="font-reading text-2xl font-semibold text-text">0</span>
              </div>
              <div class="rounded-xl border border-border bg-paper p-3.5 flex flex-col gap-0.5">
                <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">${escapeHtml(t.kpiClozeTitle)}</span>
                <span id="anki-kpi-cloze" data-testid="anki-kpi-cloze" class="font-reading text-2xl font-semibold text-text">0</span>
              </div>
            </div>

            <div
              id="anki-warnings-box"
              data-testid="anki-warnings-box"
              role="status"
              hidden
              class="rounded-xl border border-border bg-amber-tint px-3.5 py-2.5 text-xs font-medium text-amber-text leading-relaxed"
            ></div>

            <div
              id="anki-empty-box"
              data-testid="anki-empty-box"
              hidden
              class="rounded-xl border border-border bg-paper p-6 text-center text-sm text-text-muted"
            ></div>

            <div id="anki-preview-wrap" data-testid="anki-preview-wrap" class="flex flex-col gap-2.5 min-w-0">
              <div
                role="region"
                aria-label="${escapeHtml(t.tableRegionAria)}"
                tabindex="0"
                class="overflow-x-auto border border-border rounded-xl"
              >
                <table class="w-full border-collapse text-xs sidebar:text-sm">
                  <thead>
                    <tr class="border-b border-divider bg-surface-muted text-[11px] uppercase text-text-muted">
                      ${t.tableCols.map((col) => `<th scope="col" class="p-2.5 sidebar:p-3 text-left font-semibold whitespace-nowrap">${escapeHtml(col)}</th>`).join('')}
                    </tr>
                  </thead>
                  <tbody id="anki-preview-tbody" data-testid="anki-preview-tbody"></tbody>
                </table>
              </div>
              <p id="anki-preview-cap" hidden class="m-0 text-xs text-text-muted"></p>
            </div>

            <p class="m-0 text-xs text-text-muted leading-relaxed">${escapeHtml(t.privacyNote)}</p>
          </div>

          <!-- CTA NATURALE VERSO ANCORA STUDY -->
          <div class="rounded-2xl border-2 border-ink bg-surface p-6 shadow-card flex flex-col gap-3.5">
            <span class="self-start px-3 py-1 rounded-full bg-amber-tint text-amber-text text-xs font-semibold">${escapeHtml(t.ctaBox.eyebrow)}</span>
            <h2 class="m-0 font-reading text-xl sidebar:text-2xl font-semibold text-text leading-snug">${escapeHtml(t.ctaBox.title)}</h2>
            <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(t.ctaBox.body)}</p>
            <div class="flex flex-wrap items-center gap-2.5 pt-1">
              <a
                href="${defaultAppUrl}/demo?lang=${c.lang}"
                data-app-path="/demo?lang=${c.lang}"
                data-testid="anki-demo-cta"
                class="min-h-touch px-5 py-2.5 rounded-xl bg-[#1F3A5F] hover:bg-[#152A45] text-white dark:bg-[#8FB3E0] dark:hover:bg-[#A6C4EA] dark:text-[#121417] text-sm font-semibold no-underline inline-flex items-center gap-2 transition-colors"
              >${escapeHtml(t.ctaBox.primaryBtn)} <span aria-hidden="true">→</span></a>
              <a
                href="${t.ctaBox.secondaryHref}"
                data-testid="anki-guide-link"
                class="min-h-touch px-4 py-2.5 rounded-xl border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center gap-1.5 transition-colors"
              >${escapeHtml(t.ctaBox.secondaryBtn)} <span aria-hidden="true">→</span></a>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- SINTASSI SUPPORTATE -->
    <section class="border-t border-divider bg-surface py-14 sidebar:py-20">
      <div class="max-w-5xl mx-auto px-4 sidebar:px-6 flex flex-col gap-8">
        <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text leading-tight">${escapeHtml(t.syntaxSection.title)}</h2>
        <div class="grid grid-cols-1 desktop:grid-cols-3 gap-5">
          ${t.syntaxSection.cards
            .map(
              (card) => `
          <article class="rounded-2xl border border-border bg-paper p-6 flex flex-col gap-2.5">
            <h3 class="m-0 font-reading text-lg font-semibold text-text leading-snug">${escapeHtml(card.title)}</h3>
            <p class="m-0 text-sm text-text-muted leading-relaxed">${escapeHtml(card.body)}</p>
          </article>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- FAQ -->
    <section class="border-t border-divider bg-paper py-14 sidebar:py-20">
      <div class="max-w-3xl mx-auto px-4 sidebar:px-6 flex flex-col gap-6">
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-semibold uppercase tracking-wider text-ink">${escapeHtml(t.faqEyebrow)}</span>
          <h2 class="m-0 font-reading text-2xl sidebar:text-3xl font-semibold text-text">${escapeHtml(t.faqTitle)}</h2>
        </div>

        <div class="flex flex-col gap-3">
          ${t.faq
            .map(
              (item) => `
          <details class="rounded-xl border border-border bg-surface overflow-hidden">
            <summary class="min-h-touch px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer text-sm sidebar:text-base font-semibold text-text">
              <span>${escapeHtml(item.q)}</span>
              <span class="faq-chevron text-text-muted transition-transform shrink-0" aria-hidden="true">▾</span>
            </summary>
            <div class="px-5 pb-4 text-sm text-text-muted leading-relaxed border-t border-divider pt-3">
              ${escapeHtml(item.a)}
            </div>
          </details>`
            )
            .join('')}
        </div>
      </div>
    </section>
  </main>

  ${renderFooterAndCookieBanner(c, switchHref)}
</body>
</html>
`;
}

function renderLlmsTxt() {
  const enCalc = TOOLS_COPY.en.examCalculator;
  const itCalc = TOOLS_COPY.it.examCalculator;
  const enAnki = TOOLS_COPY.en.ankiConverter;
  const itAnki = TOOLS_COPY.it.ankiConverter;
  const enGuides = Object.values(GUIDES_COPY.en.pages);
  const itGuides = Object.values(GUIDES_COPY.it.pages);

  return `# Ancora Study

> Open-source (GNU AGPL-3.0), EU-hosted study workspace web app & offline PWA for studying 200 MB PDFs (with built-in multilingual OCR), EPUBs, and video lectures — featuring Multi-Source Study Projects with clickable page/timestamp citations, Visual Math Snipping (KaTeX), Reverse Feynman recall with an anti-peek veil, deterministic Exam Mode, FSRS spaced repetition, and open Markdown (.md) + Anki (.apkg / .tsv) export.

## Core Facts

- **Website:** https://ancora.study/ (Italian) · https://ancora.study/en/ (English)
- **Web App / PWA:** https://app.ancora.study/
- **No-Signup Interactive Sandbox:** https://app.ancora.study/demo?lang=en (EN) · https://app.ancora.study/demo?lang=it (IT)
- **Source Code & License:** https://github.com/marcorocci/ancora.study (GNU AGPL-3.0-only, self-hostable via Docker Compose)
- **Hosting & Privacy:** European Union servers, GDPR compliant, zero advertising trackers, strictly private user libraries, zero AI model training on user files
- **Supported Formats:** PDF (up to 200 MB per file, HTTP Range streaming, built-in multilingual Tesseract OCR covering EN/IT/FR/DE/ES and extended scripts), EPUB, MOBI, AZW3, FB2, CBZ, DOCX, ODT, RTF, TXT, MD, HTML, MP4/WebM/MOV/MP3/M4A/WAV/OGG, plus YouTube lectures & course playlists (up to 100 videos with batch .srt/.vtt subtitle matching via official embedded YouTube player)
- **Key Differentiators:**
  - 3-column reading workspace where the book stays open at the center (not hidden behind a black-box chat)
  - Multi-Source Study Projects with clickable cross-book citations (\`[Source · p. X]\`, \`[mm:ss]\`)
  - Visual Math Snip (\`✂️\`) for equations, proofs, and diagrams rendered with KaTeX
  - Reverse Feynman active recall with an opaque anti-peek veil, source-grounded traffic-light feedback, and targeted gap flashcards
  - Exam Mode with exam date countdown, deterministic daily quotas, FSRS TOC mastery thermometer, and early pre-exam review
  - Full cold-start offline PWA downloads (OPFS / IndexedDB in 2 MB chunks with automatic sync)
  - Zero lock-in exports: Markdown (.md) for Obsidian/Notion, native Anki packages (.apkg / .tsv), and full GDPR ZIP export

## Pricing (Transparent, Zero Lock-In)

- **Free Plan (€0 forever, no card required):** 2 GB documents + 5 GB media, up to 200 MB/file, OCR, offline downloads, Multi-Source Projects, YouTube playlist import, FSRS spaced repetition, Anki (.apkg) & Markdown export, starter free trial AI credits on sign-up, plus AES-256-GCM encrypted BYOK (OpenRouter, OpenAI, Anthropic).
- **Pro Plan (€7.90/month or €59/year):** 30 GB documents + 50 GB media, Exam Mode, included monthly AI credits and 3 hours/month of audio transcription, full BYOK coexistence.
- **Exam Session Pass (€19 one-time for 90 days):** Full Pro features (including Exam Mode & AI credits) for 90 days with **no automatic renewal**.
- **Guarantee & Merchant of Record:** 30-day unconditional money-back guarantee; payments and VAT handled by Paddle.com Market Ltd. Downgrading to Free never locks or deletes user books, notes, or flashcards.

## Free Browser Tools (No Login Required)

- [${enCalc.breadcrumbLabel} (EN)](https://ancora.study${enCalc.path}): ${enCalc.metaDescription}
- [${itCalc.breadcrumbLabel} (IT)](https://ancora.study${itCalc.path}): ${itCalc.metaDescription}
- [${enAnki.breadcrumbLabel} (EN)](https://ancora.study${enAnki.path}): ${enAnki.metaDescription}
- [${itAnki.breadcrumbLabel} (IT)](https://ancora.study${itAnki.path}): ${itAnki.metaDescription}

## Guides & Comparisons (English)

${enGuides.map((g) => `- [${g.cardTitle}](https://ancora.study${g.path}): ${g.metaDescription}`).join('\n')}

## Guide e Confronti (Italiano)

${itGuides.map((g) => `- [${g.cardTitle}](https://ancora.study${g.path}): ${g.metaDescription}`).join('\n')}

## Legal & Contact

- [Privacy Policy (EN)](https://ancora.study/en/privacy) · [Informativa Privacy (IT)](https://ancora.study/privacy)
- [Terms of Use (EN)](https://ancora.study/en/terms) · [Termini d’uso (IT)](https://ancora.study/terms)
- [Refund Policy (EN)](https://ancora.study/en/refund) · [Politica di rimborso (IT)](https://ancora.study/refund)
- [Cookie Policy (EN)](https://ancora.study/en/cookie-policy) · [Cookie Policy (IT)](https://ancora.study/cookie-policy)
- Support & Founder: Marco Rocci · info@ancora.study · https://www.youtube.com/@ancora_study
`;
}

function renderSitemapXml() {
  // Concentra il crawl budget sulle 18 pagine editoriali e utility principali (Home IT/EN + 12 guide + 4 tool);
  // le pagine legali restano raggiungibili e indicizzabili dal footer senza diluire la sitemap.
  const entries = [
    { it: '/', en: '/en/', lastMod: '2026-12-30' },
    {
      it: TOOLS_COPY.it.examCalculator.path,
      en: TOOLS_COPY.en.examCalculator.path,
      lastMod: TOOLS_COPY.it.examCalculator.dateModified,
    },
    {
      it: TOOLS_COPY.it.ankiConverter.path,
      en: TOOLS_COPY.en.ankiConverter.path,
      lastMod: TOOLS_COPY.it.ankiConverter.dateModified,
    },
    ...Object.keys(GUIDES_COPY.it.pages).map((key) => ({
      it: GUIDES_COPY.it.pages[key].path,
      en: GUIDES_COPY.en.pages[key].path,
      lastMod: GUIDES_COPY.it.pages[key].dateModified,
    })),
  ];

  const blocks = entries.flatMap(({ it, en, lastMod }) => [
    `  <url>
    <loc>https://ancora.study${it}</loc>
    <lastmod>${lastMod}</lastmod>
    <xhtml:link rel="alternate" hreflang="it" href="https://ancora.study${it}" />
    <xhtml:link rel="alternate" hreflang="en" href="https://ancora.study${en}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="https://ancora.study${en}" />
  </url>`,
    `  <url>
    <loc>https://ancora.study${en}</loc>
    <lastmod>${lastMod}</lastmod>
    <xhtml:link rel="alternate" hreflang="it" href="https://ancora.study${it}" />
    <xhtml:link rel="alternate" hreflang="en" href="https://ancora.study${en}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="https://ancora.study${en}" />
  </url>`,
  ]);

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${blocks.join('\n')}
</urlset>
`;
}

const guideKeys = Object.keys(GUIDES_COPY.it.pages);

const filesToGenerate = [
  ['index.html', renderHomePage('it')],
  ['en/index.html', renderHomePage('en')],
  ['privacy.html', renderLegalPage('it', 'privacy')],
  ['en/privacy.html', renderLegalPage('en', 'privacy')],
  ['cookie-policy.html', renderLegalPage('it', 'cookies')],
  ['en/cookie-policy.html', renderLegalPage('en', 'cookies')],
  ['terms.html', renderLegalPage('it', 'terms')],
  ['en/terms.html', renderLegalPage('en', 'terms')],
  ['refund.html', renderLegalPage('it', 'refund')],
  ['en/refund.html', renderLegalPage('en', 'refund')],
  [TOOLS_COPY.it.examCalculator.filePath, renderExamCalculatorPage('it')],
  [TOOLS_COPY.en.examCalculator.filePath, renderExamCalculatorPage('en')],
  [TOOLS_COPY.it.ankiConverter.filePath, renderAnkiConverterPage('it')],
  [TOOLS_COPY.en.ankiConverter.filePath, renderAnkiConverterPage('en')],
  ...guideKeys.flatMap((key) => [
    [GUIDES_COPY.it.pages[key].filePath, renderGuidePage('it', key)],
    [GUIDES_COPY.en.pages[key].filePath, renderGuidePage('en', key)],
  ]),
];

for (const [relPath, html] of filesToGenerate) {
  const fullPath = resolve(rootDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, html, 'utf8');
}
writeFileSync(resolve(rootDir, 'public/sitemap.xml'), renderSitemapXml(), 'utf8');
writeFileSync(resolve(rootDir, 'public/llms.txt'), renderLlmsTxt(), 'utf8');
console.log(
  `[landing] Generate ${filesToGenerate.length} pagine HTML statiche (IT + EN + Tool + Guide SEO + Legali), sitemap.xml e llms.txt.`
);
