import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

async function assertSeoMetaLengths(page: Page) {
  const { title, titleLen, descLen, h1Count, enHref, xDefaultHref } = await page.evaluate(() => ({
    title: document.title.trim(),
    titleLen: document.title.trim().length,
    descLen: (
      document.querySelector('meta[name="description"]')?.getAttribute('content') ?? ''
    ).trim().length,
    h1Count: document.querySelectorAll('h1').length,
    enHref:
      document.querySelector('link[rel="alternate"][hreflang="en"]')?.getAttribute('href') ?? '',
    xDefaultHref:
      document.querySelector('link[rel="alternate"][hreflang="x-default"]')?.getAttribute('href') ??
      '',
  }));
  expect(title).toContain('Ancora Study');
  expect(titleLen).toBeGreaterThanOrEqual(30);
  expect(titleLen).toBeLessThanOrEqual(60);
  expect(descLen).toBeGreaterThanOrEqual(110);
  expect(descLen).toBeLessThanOrEqual(155);
  expect(h1Count).toBe(1);
  expect(enHref).toMatch(/^https:\/\/ancora\.study\/en\//);
  expect(xDefaultHref).toBe(enHref);
}

async function assertLandingAccessibilityAndTouchTargets(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const undersized = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'a, button, summary, input:not([type="checkbox"]):not([type="hidden"]), select'
      )
    );
    const bad: string[] = [];
    for (const el of candidates) {
      if (el.dataset.inlineLink === 'true') continue;
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.classList.contains('sr-only') ||
        el.closest('[hidden]')
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        bad.push(
          `${el.tagName}#${el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`
        );
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);
}

test.describe('Ancora Landing Page — IT/EN, Mockup Interattivo e Conformità Garante Privacy', () => {
  test('landing_it_en_cookieConsentEqualProminence_interactiveWorkspaceAndLegalPages', async ({
    page,
  }) => {
    // 1. Home Italiana + Banner Cookie visibile con pari evidenza grafica tra Rifiuta e Accetta tutti
    await page.goto('/');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();
    await expect(page.getByTestId('cookie-customize-panel')).toBeHidden();

    const rejectBtn = page.getByTestId('cookie-reject-btn');
    const acceptBtn = page.getByTestId('cookie-accept-btn');
    const rejectBox = await rejectBtn.boundingBox();
    const acceptBox = await acceptBtn.boundingBox();
    expect(rejectBox).not.toBeNull();
    expect(acceptBox).not.toBeNull();
    expect(Math.abs(rejectBox!.height - acceptBox!.height)).toBeLessThanOrEqual(1.5);

    // P0: su telefono (390 px) il banner cookie resta compatto (<= 200 px) e lascia la CTA hero sopra il banner;
    // su desktop (1280 px) la navbar resta su 1 riga (<= 72 px)
    const viewportWidth = page.viewportSize()?.width ?? 1280;
    const bannerCardBox = await page.locator('#cookie-banner > div').boundingBox();
    const heroCtaBox = await page.getByTestId('hero-register-cta').boundingBox();
    const headerBox = await page.locator('header').boundingBox();
    expect(bannerCardBox).not.toBeNull();
    expect(heroCtaBox).not.toBeNull();
    expect(headerBox).not.toBeNull();
    if (viewportWidth < 768) {
      expect(bannerCardBox!.height).toBeLessThanOrEqual(200);
      expect(heroCtaBox!.y + heroCtaBox!.height).toBeLessThanOrEqual(bannerCardBox!.y);
    } else {
      expect(headerBox!.height).toBeLessThanOrEqual(72);
    }

    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    // 2. Rifiuto cookie opzionali: salva analytics=false e chiude il banner
    await rejectBtn.click();
    await expect(banner).toBeHidden();
    const storedAfterReject = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('ancora_cookie_consent_v1') ?? '{}')
    );
    expect(storedAfterReject.analytics).toBe(false);

    // 3. Riapertura da «Preferenze cookie» nel footer + consenso granulare
    await page.getByTestId('footer-cookie-preferences').click();
    await expect(banner).toBeVisible();
    await expect(page.getByTestId('cookie-customize-panel')).toBeVisible();
    await page.getByTestId('cookie-analytics-checkbox').check();
    await page.getByTestId('cookie-save-prefs-btn').click();
    await expect(banner).toBeHidden();
    const storedAfterCustom = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('ancora_cookie_consent_v1') ?? '{}')
    );
    expect(storedAfterCustom.analytics).toBe(true);

    // 4. Verifica CTA dev (:4174 -> :5173/register e /demo?lang=it), JSON-LD Home e Mockup interattivo a 6 tab
    await expect(page.getByTestId('hero-register-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/register'
    );
    await expect(page.getByTestId('hero-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=it'
    );
    await expect(page.getByTestId('showcase-live-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=it'
    );
    await expect(page.getByTestId('final-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=it'
    );

    const homeJsonLd = await page.evaluate(() => {
      const raw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '[]';
      return JSON.parse(raw) as Array<{
        '@type'?: string;
        name?: string;
        alternateName?: string;
        sameAs?: string[];
        address?: { streetAddress?: string; postalCode?: string };
        contactPoint?: { email?: string };
      }>;
    });
    const homeJsonLdTypes = homeJsonLd.map((entry) => entry['@type']);
    expect(homeJsonLdTypes).toEqual(
      expect.arrayContaining(['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage'])
    );
    const orgSchema = homeJsonLd.find((entry) => entry['@type'] === 'Organization');
    expect(orgSchema?.name).toBe('Ancora Study');
    expect(orgSchema?.alternateName).toBe('Ancora');
    expect(orgSchema?.address?.streetAddress).toBe('Via Nizza 78');
    expect(orgSchema?.address?.postalCode).toBe('00198');
    expect(orgSchema?.contactPoint?.email).toBe('info@ancora.study');
    expect(orgSchema?.sameAs).toEqual(
      expect.arrayContaining([
        'https://github.com/marcorocci/ancora.study',
        'https://www.youtube.com/@ancora_study',
      ])
    );
    const appSchema = homeJsonLd.find((entry) => entry['@type'] === 'SoftwareApplication');
    expect(appSchema?.name).toBe('Ancora Study');
    expect(appSchema?.alternateName).toBe('Ancora');

    // Branding «Ancora Study» coerente con Google OAuth, zero overflow orizzontale, link legali puliti e clausola Google/AI NCII
    await expect(page.locator('header')).toContainText('Ancora Study');
    await expect(page.locator('main')).toContainText('Ancora Study');
    await expect(page.locator('footer')).toContainText('Ancora Study');
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
      'content',
      'Ancora Study'
    );
    await expect(page.getByTestId('footer-privacy-link')).toHaveAttribute('href', '/privacy');
    await expect(page.getByTestId('footer-terms-link')).toHaveAttribute('href', '/terms');
    await expect(page.getByTestId('footer-refund-link')).toHaveAttribute('href', '/refund');
    await expect(page.getByTestId('pricing-refund-link')).toHaveAttribute('href', '/refund');
    await expect(page.getByTestId('footer-operator-address')).toContainText(
      'Via Nizza 78, 00198 Roma'
    );
    await expect(page.getByTestId('home-compliance-privacy-link')).toHaveAttribute(
      'href',
      '/privacy'
    );
    await expect(page.getByTestId('home-compliance-terms-link')).toHaveAttribute('href', '/terms');
    await expect(page.getByTestId('home-google-compliance')).toContainText('YouTube API Services');
    await expect(page.getByTestId('home-google-compliance')).toContainText(
      'Google API Services User Data Policy'
    );
    await expect(page.getByTestId('home-google-compliance')).toContainText('AI NCII');
    const hasHomeOverflowIt = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasHomeOverflowIt).toBe(false);

    await expect(banner).toHaveAttribute('data-nosnippet', '');
    await expect(page.getByTestId('footer-github-link')).toHaveAttribute(
      'href',
      'https://github.com/marcorocci/ancora.study'
    );
    await expect(page.getByTestId('footer-youtube-link')).toHaveAttribute(
      'href',
      'https://www.youtube.com/@ancora_study'
    );

    // Salto incrociato nel Tab 1
    await page.getByTestId('demo-cite-slides').click();
    await expect(page.locator('#demo-doc-slides')).toBeVisible();

    // Tab 2 (Ritaglio Formule ✂️)
    await page.getByTestId('demo-tab-snip').click();
    await expect(page.locator('#demo-panel-snip')).toBeVisible();

    // Tab 3 (Mappe & Quiz AI interattivo)
    await page.getByTestId('demo-tab-studio').click();
    await page.getByTestId('demo-quiz-correct').click();
    await expect(page.locator('#demo-quiz-feedback')).toContainText('Esatto!');

    // Tab 4 (Ripasso FSRS & Anki interattivo: pulsanti valutazione reali mostrati solo dopo Mostra risposta)
    await page.getByTestId('demo-tab-fsrs').click();
    await expect(page.getByTestId('demo-fsrs-ratings')).toBeHidden();
    await page.getByTestId('demo-fsrs-toggle').click();
    await expect(page.locator('#demo-fsrs-answer')).toBeVisible();
    await expect(page.getByTestId('demo-fsrs-ratings')).toBeVisible();
    await page.getByTestId('demo-fsrs-rating-2').click();
    await expect(page.getByTestId('demo-fsrs-feedback')).toContainText('Bene · 6g');
    await assertLandingAccessibilityAndTouchTargets(page);

    // Tab 5 (Metodo Feynman Inverso: velo anti-sbirciata + salto citazione)
    await page.getByTestId('demo-tab-feynman').click();
    await expect(page.getByTestId('demo-feynman-veil')).toBeVisible();
    await expect(page.getByTestId('demo-feynman-book')).toBeHidden();
    await page.getByTestId('demo-feynman-veil-toggle').click();
    await expect(page.getByTestId('demo-feynman-book')).toBeVisible();
    await page.getByTestId('demo-feynman-veil-toggle').click();
    await expect(page.getByTestId('demo-feynman-veil')).toBeVisible();
    await page.getByTestId('demo-feynman-cite').click();
    await expect(page.getByTestId('demo-feynman-book')).toBeVisible();
    await assertLandingAccessibilityAndTouchTargets(page);

    // Tab 6 (Modalità Esame: termometro padronanza sull'Indice cliccabile)
    await page.getByTestId('demo-tab-exam').click();
    await expect(page.getByTestId('demo-exam-detail-title')).toContainText('Cap. 24');
    await page.getByTestId('demo-exam-chapter-ch25').click();
    await expect(page.getByTestId('demo-exam-detail-title')).toContainText('Cap. 25');
    await assertLandingAccessibilityAndTouchTargets(page);

    // 5. Verifica WCAG 2.1 AA anche in Tema Scuro (con Tab 6 attivo)
    await page.getByTestId('theme-toggle').click();
    await assertLandingAccessibilityAndTouchTargets(page);

    // 6. Switch in Inglese (/en/) + verifica branding, conformità Google, localizzazione mappa Tab 3 e accessibilità
    await page.getByTestId('locale-switch').click();
    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.locator('h1')).toContainText('Your book stays at the center.');
    await expect(page.locator('header')).toContainText('Ancora Study');
    await expect(page.getByTestId('hero-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=en'
    );
    await expect(page.getByTestId('showcase-live-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=en'
    );
    await expect(page.getByTestId('final-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=en'
    );
    await expect(page.getByTestId('footer-privacy-link')).toHaveAttribute('href', '/en/privacy');
    await expect(page.getByTestId('footer-terms-link')).toHaveAttribute('href', '/en/terms');
    await expect(page.getByTestId('footer-refund-link')).toHaveAttribute('href', '/en/refund');
    await expect(page.getByTestId('pricing-refund-link')).toHaveAttribute('href', '/en/refund');
    await expect(page.getByTestId('footer-operator-address')).toContainText(
      'Via Nizza 78, 00198 Rome'
    );
    await expect(page.getByTestId('home-google-compliance')).toContainText('YouTube API Services');
    await expect(page.getByTestId('home-google-compliance')).toContainText('AI NCII');
    const hasHomeOverflowEn = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasHomeOverflowEn).toBe(false);
    await page.getByTestId('demo-tab-studio').click();
    await expect(page.locator('#demo-panel-studio')).toContainText('Single-Source Shortest Paths');
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    // 7. Pagine legali IT + EN: Privacy (Marco Rocci, Google Limited Use, YouTube API, link revoca), Cookie Policy e Termini (anti-AI NCII)
    await page.goto('/privacy');
    await expect(page.locator('h1')).toContainText('Informativa sulla Privacy');
    await expect(page.locator('h1')).toContainText('Ancora Study');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/privacy'
    );
    await expect(page.locator('main')).toContainText('Marco Rocci');
    await expect(page.locator('main')).toContainText('info@ancora.study');
    await expect(page.locator('main')).toContainText('YouTube API Services');
    await expect(page.locator('main')).toContainText('Google API Services User Data Policy');
    await expect(page.locator('main')).toContainText('Limited Use');
    await expect(page.locator('main')).toContainText('GitHub, Inc.');
    await expect(page.locator('main')).toContainText('Data Privacy Framework');
    await expect(
      page.locator('main a[href="https://policies.google.com/privacy"]')
    ).toBeVisible();
    await expect(
      page.locator('main a[href="https://security.google.com/settings/security/permissions"]')
    ).toBeVisible();
    await expect(
      page.locator('main a[href="https://github.com/settings/applications"]')
    ).toBeVisible();
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    await page.goto('/en/privacy');
    await expect(page.locator('h1')).toContainText('Privacy Policy');
    await expect(page.locator('h1')).toContainText('Ancora Study');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/privacy'
    );
    await expect(page.locator('main')).toContainText('YouTube API Services');
    await expect(page.locator('main')).toContainText('Google API Services User Data Policy');
    await expect(page.locator('main')).toContainText('Limited Use');
    await expect(page.locator('main')).toContainText('GitHub, Inc.');
    await expect(page.locator('main')).toContainText('Data Privacy Framework');
    await expect(
      page.locator('main a[href="https://policies.google.com/privacy"]')
    ).toBeVisible();
    await expect(
      page.locator('main a[href="https://security.google.com/settings/security/permissions"]')
    ).toBeVisible();
    await expect(
      page.locator('main a[href="https://github.com/settings/applications"]')
    ).toBeVisible();
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    await page.goto('/cookie-policy');
    await expect(page.locator('h1')).toContainText('Cookie Policy');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/cookie-policy'
    );
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);
    await page.getByTestId('cookie-page-open-prefs').click();
    await expect(page.getByTestId('cookie-banner')).toBeVisible();

    await page.goto('/terms');
    await expect(page.locator('h1')).toContainText('Termini');
    await expect(page.locator('h1')).toContainText('Ancora Study');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/terms'
    );
    await expect(page.locator('main')).toContainText('Marco Rocci');
    await expect(page.locator('main')).toContainText('Via Nizza 78, 00198 Roma');
    await expect(page.locator('main')).toContainText('info@ancora.study');
    await expect(page.locator('main')).toContainText('AI NCII');
    await expect(page.locator('main a[href="https://www.youtube.com/t/terms"]')).toBeVisible();
    await expect(page.locator('main a[href="/refund"]')).toBeVisible();
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    await page.goto('/en/terms');
    await expect(page.locator('h1')).toContainText('Terms of Use');
    await expect(page.locator('h1')).toContainText('Ancora Study');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/terms'
    );
    await expect(page.locator('main')).toContainText('Via Nizza 78, 00198 Rome');
    await expect(page.locator('main')).toContainText('info@ancora.study');
    await expect(page.locator('main')).toContainText('AI NCII');
    await expect(page.locator('main a[href="https://www.youtube.com/t/terms"]')).toBeVisible();
    await expect(page.locator('main a[href="/en/refund"]')).toBeVisible();
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    // 8. Politica di rimborso Paddle-compliant (IT + EN): garanzia incondizionata 30 giorni + contatti espliciti
    await page.goto('/refund');
    await expect(page.locator('h1')).toContainText('Politica di rimborso');
    await expect(page.locator('h1')).toContainText('Ancora Study');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/refund'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/refund'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/refund'
    );
    await expect(page.locator('main')).toContainText('30 giorni');
    await expect(page.locator('main')).toContainText('Paddle.com Market Ltd');
    await expect(page.locator('main')).toContainText('Via Nizza 78, 00198 Roma');
    await expect(page.locator('main')).toContainText('info@ancora.study');
    await expect(page.locator('main a[href="https://paddle.net"]')).toBeVisible();
    await expect(page.locator('main a[href="mailto:info@ancora.study"]')).toBeVisible();
    const hasRefundOverflowIt = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasRefundOverflowIt).toBe(false);
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    await page.getByTestId('locale-switch').click();
    await expect(page).toHaveURL(/\/en\/refund$/);
    await expect(page.locator('h1')).toContainText('Refund Policy');
    await expect(page.locator('h1')).toContainText('Ancora Study');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/refund'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="it"]')).toHaveAttribute(
      'href',
      'https://ancora.study/refund'
    );
    await expect(page.locator('main')).toContainText('30 calendar days');
    await expect(page.locator('main')).toContainText('Paddle.com Market Ltd');
    await expect(page.locator('main')).toContainText('Via Nizza 78, 00198 Rome');
    await expect(page.locator('main')).toContainText('info@ancora.study');
    await expect(page.locator('main a[href="https://paddle.net"]')).toBeVisible();
    await expect(page.locator('main a[href="mailto:info@ancora.study"]')).toBeVisible();
    const hasRefundOverflowEn = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasRefundOverflowEn).toBe(false);
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);
  });

  test('seo_ogPngMeta_and_allVerticalGuidePages_it_en_accessibleWithoutHorizontalOverflow', async ({
    page,
    request,
  }) => {
    // 1. Verifica Open Graph PNG 1200x630 (IT + EN) raggiungibili come image/png
    await page.goto('/');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://ancora.study/og-cover.png'
    );
    await expect(page.locator('meta[property="og:image:type"]')).toHaveAttribute(
      'content',
      'image/png'
    );
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
      'content',
      'https://ancora.study/og-cover.png'
    );

    const ogItRes = await request.get('/og-cover.png');
    expect(ogItRes.status()).toBe(200);
    expect(ogItRes.headers()['content-type']).toContain('image/png');

    const ogEnRes = await request.get('/og-cover-en.png');
    expect(ogEnRes.status()).toBe(200);
    expect(ogEnRes.headers()['content-type']).toContain('image/png');

    await page.goto('/en/');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://ancora.study/og-cover-en.png'
    );

    // 2. Verifica tutte e 10 le pagine SEO verticali (5 IT + 5 EN): clean URL, canonical, hreflang, visual dedicato, JSON-LD Article, zero overflow, WCAG 2.1 AA
    const guidePairs: Array<{
      itPath: string;
      enPath: string;
      itH1: string;
      enH1: string;
      itImg: string;
      enImg: string;
    }> = [
      {
        itPath: '/alternativa-notebooklm',
        enPath: '/en/notebooklm-alternative',
        itH1: 'NotebookLM',
        enH1: 'NotebookLM alternative',
        itImg: '/guides/notebooklm-it.png',
        enImg: '/guides/notebooklm-en.png',
      },
      {
        itPath: '/studiare-pdf-universitari',
        enPath: '/en/study-pdf-textbooks',
        itH1: 'PDF universitari',
        enH1: 'PDF textbooks',
        itImg: '/guides/pdf-it.png',
        enImg: '/guides/pdf-en.png',
      },
      {
        itPath: '/flashcard-fsrs-da-pdf',
        enPath: '/en/pdf-to-fsrs-flashcards',
        itH1: 'flashcard FSRS',
        enH1: 'FSRS flashcards',
        itImg: '/guides/fsrs-it.png',
        enImg: '/guides/fsrs-en.png',
      },
      {
        itPath: '/metodo-feynman-e-modalita-esame',
        enPath: '/en/feynman-technique-exam-mode',
        itH1: 'Metodo Feynman',
        enH1: 'Reverse Feynman',
        itImg: '/guides/exam-feynman-it.png',
        enImg: '/guides/exam-feynman-en.png',
      },
      {
        itPath: '/ocr-pdf-scansionati-e-anki',
        enPath: '/en/ocr-scanned-pdf-anki-offline',
        itH1: 'Anki',
        enH1: 'Anki .apkg',
        itImg: '/guides/ocr-anki-it.png',
        enImg: '/guides/ocr-anki-en.png',
      },
      {
        itPath: '/studiare-playlist-youtube',
        enPath: '/en/study-youtube-playlists',
        itH1: 'playlist YouTube',
        enH1: 'YouTube Course Playlist',
        itImg: '/guides/youtube-playlist-it.png',
        enImg: '/guides/youtube-playlist-en.png',
      },
    ];

    for (const pair of guidePairs) {
      await page.goto(pair.itPath);
      await expect(page.locator('h1')).toContainText(pair.itH1);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        `https://ancora.study${pair.itPath}`
      );
      await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
        'href',
        `https://ancora.study${pair.enPath}`
      );
      await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
        'href',
        `https://ancora.study${pair.enPath}`
      );
      await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article');
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        `https://ancora.study${pair.itImg}`
      );
      await expect(page.getByTestId('guide-hero-visual')).toBeVisible();
      const itVisualRes = await request.get(pair.itImg);
      expect(itVisualRes.status()).toBe(200);
      expect(itVisualRes.headers()['content-type']).toContain('image/png');

      // JSON-LD valido (Article + SoftwareApplication + BreadcrumbList + FAQPage)
      const jsonLdTypes = await page.evaluate(() => {
        const raw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '[]';
        const parsed = JSON.parse(raw) as Array<{ '@type'?: string }>;
        return parsed.map((entry) => entry['@type']);
      });
      expect(jsonLdTypes).toEqual(
        expect.arrayContaining(['Article', 'SoftwareApplication', 'BreadcrumbList', 'FAQPage'])
      );

      // Nessun overflow orizzontale (critico su mobile 390px con tabelle comparative e visual)
      const hasOverflowIt = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(hasOverflowIt).toBe(false);

      await assertSeoMetaLengths(page);
      await assertLandingAccessibilityAndTouchTargets(page);

      // Switch lingua bidirezionale dalla pagina guida IT -> guida EN corrispondente
      await page.getByTestId('locale-switch').click();
      await expect(page).toHaveURL(new RegExp(`${pair.enPath}$`));
      await expect(page.locator('h1')).toContainText(pair.enH1);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        `https://ancora.study${pair.enPath}`
      );
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        `https://ancora.study${pair.enImg}`
      );
      await expect(page.getByTestId('guide-hero-visual')).toBeVisible();
      const enVisualRes = await request.get(pair.enImg);
      expect(enVisualRes.status()).toBe(200);
      expect(enVisualRes.headers()['content-type']).toContain('image/png');

      const hasOverflowEn = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(hasOverflowEn).toBe(false);

      await assertSeoMetaLengths(page);
      await assertLandingAccessibilityAndTouchTargets(page);
    }

    // 3. Verifica sitemap.xml (16 pagine editoriali + tool IT/EN), assenza llms.txt da sitemap e file chiave IndexNow
    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapBody = await sitemapRes.text();
    for (const pair of guidePairs) {
      expect(sitemapBody).toContain(`https://ancora.study${pair.itPath}`);
      expect(sitemapBody).toContain(`https://ancora.study${pair.enPath}`);
      expect(sitemapBody).toContain(
        `<xhtml:link rel="alternate" hreflang="x-default" href="https://ancora.study${pair.enPath}" />`
      );
    }
    expect(sitemapBody).toContain('https://ancora.study/calcolatore-piano-esame');
    expect(sitemapBody).toContain('https://ancora.study/en/exam-study-plan-calculator');
    expect(sitemapBody).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://ancora.study/en/exam-study-plan-calculator" />'
    );
    expect(sitemapBody).toContain('https://ancora.study/convertitore-anki-apkg');
    expect(sitemapBody).toContain('https://ancora.study/en/markdown-csv-to-anki-apkg');
    expect(sitemapBody).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://ancora.study/en/markdown-csv-to-anki-apkg" />'
    );
    expect(sitemapBody).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://ancora.study/en/" />'
    );
    expect(sitemapBody).not.toContain('llms.txt');
    const locMatches = sitemapBody.match(/<loc>https:\/\/ancora\.study[^<]+<\/loc>/g) ?? [];
    expect(locMatches).toHaveLength(18);

    const indexNowRes = await request.get('/8f3c2a91e4b7d605a2c8f19e3b74d5a0.txt');
    expect(indexNowRes.status()).toBe(200);
    expect((await indexNowRes.text()).trim()).toBe('8f3c2a91e4b7d605a2c8f19e3b74d5a0');
  });

  test('p0_mobile360_cookieBannerCompactAndHeroCtaAboveFold_itAndEn', async ({ browser }) => {
    for (const path of ['/', '/en/']) {
      const ctx = await browser.newContext({
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      await page.goto(path);
      await expect(page.getByTestId('cookie-banner')).toBeVisible();
      const bannerBox = await page.locator('#cookie-banner > div').boundingBox();
      const rejectBox = await page.getByTestId('cookie-reject-btn').boundingBox();
      const acceptBox = await page.getByTestId('cookie-accept-btn').boundingBox();
      const customBox = await page.getByTestId('cookie-customize-btn').boundingBox();
      expect(bannerBox).not.toBeNull();
      expect(rejectBox).not.toBeNull();
      expect(acceptBox).not.toBeNull();
      expect(customBox).not.toBeNull();
      // Anche a 360 px i 3 pulsanti restano sulla stessa riga e il banner resta <= 200 px
      expect(bannerBox!.height).toBeLessThanOrEqual(200);
      expect(Math.abs(rejectBox!.y - acceptBox!.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(customBox!.y - rejectBox!.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(rejectBox!.height - acceptBox!.height)).toBeLessThanOrEqual(1.5);
      await assertLandingAccessibilityAndTouchTargets(page);
      await ctx.close();
    }
  });

  test('smartLocaleBar_showsForMismatchedBrowser_switchesExactPage_andPersistsChoice', async ({
    browser,
  }) => {
    // 1. Browser internazionale non-IT (de-DE) su pagine IT: nessun redirect SEO, mostra barra EN con link alla stessa pagina esatta
    const intlCtx = await browser.newContext({
      locale: 'de-DE',
      viewport: { width: 1280, height: 800 },
    });
    const intlPage = await intlCtx.newPage();
    await intlPage.goto('/');
    await expect(intlPage).toHaveURL(/\/$/);
    const intlBar = intlPage.getByTestId('locale-suggestion-bar');
    await expect(intlBar).toBeVisible();
    await expect(intlBar).toHaveAttribute('data-nosnippet', '');
    await expect(intlBar).toHaveAttribute('lang', 'en');
    await expect(intlPage.getByTestId('locale-suggestion-switch')).toHaveAttribute('href', '/en/');
    await assertLandingAccessibilityAndTouchTargets(intlPage);

    // Su /terms propone esattamente /en/terms e il clic salva la preferenza
    await intlPage.goto('/terms');
    await expect(intlBar).toBeVisible();
    await expect(intlPage.getByTestId('locale-suggestion-switch')).toHaveAttribute(
      'href',
      '/en/terms'
    );
    await intlPage.getByTestId('locale-suggestion-switch').click();
    await expect(intlPage).toHaveURL(/\/en\/terms$/);
    await expect(intlPage.getByTestId('locale-suggestion-bar')).toBeHidden();
    const savedEnPref = await intlPage.evaluate(() =>
      localStorage.getItem('ancora_landing_locale_pref_v1')
    );
    expect(savedEnPref).toBe('en');

    // Se l'utente torna manualmente in italiano dal selettore navbar, la scelta IT viene salvata e la barra non riappare
    await intlPage.getByTestId('locale-switch').click();
    await expect(intlPage).toHaveURL(/\/terms$/);
    await expect(intlPage.getByTestId('locale-suggestion-bar')).toBeHidden();
    const savedItPref = await intlPage.evaluate(() =>
      localStorage.getItem('ancora_landing_locale_pref_v1')
    );
    expect(savedItPref).toBe('it');
    await intlCtx.close();

    // 2. Browser italiano (it-IT): nascosta su /, visibile su /en/ con dismiss persistente
    const itCtx = await browser.newContext({
      locale: 'it-IT',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const itPage = await itCtx.newPage();
    await itPage.goto('/');
    await expect(itPage.getByTestId('locale-suggestion-bar')).toBeHidden();

    await itPage.goto('/en/');
    const itBarOnEn = itPage.getByTestId('locale-suggestion-bar');
    await expect(itBarOnEn).toBeVisible();
    await expect(itBarOnEn).toHaveAttribute('lang', 'it');
    await expect(itPage.getByTestId('locale-suggestion-switch')).toHaveAttribute('href', '/');
    const hasOverflowMobile = await itPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflowMobile).toBe(false);
    await assertLandingAccessibilityAndTouchTargets(itPage);

    await itPage.getByTestId('locale-suggestion-dismiss').click();
    await expect(itBarOnEn).toBeHidden();
    await itPage.reload();
    await expect(itPage.getByTestId('locale-suggestion-bar')).toBeHidden();
    await itCtx.close();
  });

  test('examCalculatorTool_it_en_interactiveMath_export_darkMode_mobile360_and_llmsTxt', async ({
    page,
    request,
    browser,
  }) => {
    // 1. Verifica linking interno da Home, Footer e guida Feynman/Esame verso il Calcolatore Piano Esame
    await page.goto('/');
    await expect(page.getByTestId('home-tool-exam-calculator')).toHaveAttribute(
      'href',
      '/calcolatore-piano-esame'
    );
    await expect(page.getByTestId('footer-tool-exam-calculator')).toHaveAttribute(
      'href',
      '/calcolatore-piano-esame'
    );
    await page.goto('/metodo-feynman-e-modalita-esame');
    await expect(page.getByTestId('guide-tool-cta')).toHaveAttribute(
      'href',
      '/calcolatore-piano-esame'
    );

    // 2. Pagina IT: SEO meta bounds, canonical, hreflang, OG PNG 200, JSON-LD WebApplication, A11y + touch targets (chiaro + scuro)
    await page.goto('/calcolatore-piano-esame');
    await expect(page.locator('h1')).toContainText('Calcolatore Piano di Studio');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/calcolatore-piano-esame'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/exam-study-plan-calculator'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/exam-study-plan-calculator'
    );
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://ancora.study/guides/exam-calculator-it.png'
    );
    const calcVisualIt = await request.get('/guides/exam-calculator-it.png');
    expect(calcVisualIt.status()).toBe(200);
    expect(calcVisualIt.headers()['content-type']).toContain('image/png');

    const jsonLdIt = await page.evaluate(() => {
      const raw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '[]';
      return (JSON.parse(raw) as Array<{ '@type'?: string }>).map((e) => e['@type']);
    });
    expect(jsonLdIt).toEqual(
      expect.arrayContaining(['WebApplication', 'BreadcrumbList', 'FAQPage'])
    );

    // Chiudi banner cookie così i pulsanti export in basso non sono mai coperti su 390 px
    if (await page.getByTestId('cookie-reject-btn').isVisible()) {
      await page.getByTestId('cookie-reject-btn').click();
    }

    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);
    const hasOverflowIt = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflowIt).toBe(false);

    // Verifica piano di default già renderizzato al caricamento (220 pag, 21 gg, 5 gg/sett, 4 buffer -> 20 pag/giorno)
    await expect(page.getByTestId('calc-kpi-pace-value')).toContainText('20 pag./giorno');
    await expect(page.getByTestId('calc-workload-badge')).toContainText('Ritmo sostenibile');
    await expect(page.getByTestId('calc-weeks-tbody').locator('tr')).toHaveCount(3);
    await expect(page.getByTestId('calc-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=it'
    );

    // Preset Concorso pubblico (800 pag, 60 gg, 6 gg/sett, 7 buffer)
    await page.getByTestId('calc-preset-concorso').click();
    await expect(page.getByTestId('calc-plan-heading')).toHaveText('Concorso pubblico');
    await expect(page.getByTestId('calc-kpi-remaining-value')).toContainText('800 pagine');

    // Passaggio a Capitoli + modalità valida solo ripasso (completed >= total)
    await page.getByTestId('calc-unit-chapters').click();
    await page.getByTestId('calc-total-units').fill('12');
    await page.getByTestId('calc-completed-units').fill('12');
    await expect(page.getByTestId('calc-workload-badge')).toContainText('Modalità solo ripasso');
    await expect(page.getByTestId('calc-notice-box')).toBeVisible();
    await expect(page.getByTestId('calc-download-md')).toBeEnabled();

    // Validazione data passata -> alert inline accessibile + export disabilitati
    await page.getByTestId('calc-exam-date').fill('2020-01-01');
    await expect(page.getByTestId('calc-error-box')).toBeVisible();
    await expect(page.getByTestId('calc-results-wrap')).toBeHidden();
    await expect(page.getByTestId('calc-copy-md')).toBeDisabled();

    // Ripristina predefiniti -> torna valido e testa Copia Markdown + Download .md
    await page.getByTestId('calc-reset-btn').click();
    await expect(page.getByTestId('calc-error-box')).toBeHidden();
    await expect(page.getByTestId('calc-results-wrap')).toBeVisible();
    await page.getByTestId('calc-exam-name').fill('Diritto Privato');
    await page.getByTestId('calc-copy-md').click();
    await expect(page.getByTestId('calc-action-status')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('calc-download-md').click(),
    ]);
    expect(download.suggestedFilename()).toBe('piano-studio-esame.md');
    const mdStream = await download.createReadStream();
    expect(mdStream).not.toBeNull();
    const mdChunks: Buffer[] = [];
    for await (const chunk of mdStream!) {
      mdChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const mdContent = Buffer.concat(mdChunks).toString('utf8');
    expect(mdContent).toContain('# Diritto Privato');
    expect(mdContent).toContain('https://ancora.study/calcolatore-piano-esame');

    // Tema scuro su pagina calcolatore IT -> zero violazioni WCAG 2.1 AA
    await page.getByTestId('theme-toggle').click();
    await assertLandingAccessibilityAndTouchTargets(page);

    // 3. Switch lingua bidirezionale IT -> EN (/en/exam-study-plan-calculator) + verifica WCAG in chiaro e scuro
    await page.getByTestId('locale-switch').click();
    await expect(page).toHaveURL(/\/en\/exam-study-plan-calculator$/);
    await expect(page.locator('h1')).toContainText('Exam & Certification Study Plan Calculator');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/exam-study-plan-calculator'
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://ancora.study/guides/exam-calculator-en.png'
    );
    const calcVisualEn = await request.get('/guides/exam-calculator-en.png');
    expect(calcVisualEn.status()).toBe(200);
    expect(calcVisualEn.headers()['content-type']).toContain('image/png');
    await expect(page.getByTestId('calc-kpi-pace-value')).toContainText('20 pp./day');
    await expect(page.getByTestId('calc-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=en'
    );
    const hasOverflowEn = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflowEn).toBe(false);
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    // 4. Verifica viewport 360 px senza overflow orizzontale (NF-30)
    const ctx360 = await browser.newContext({
      viewport: { width: 360, height: 800 },
      isMobile: true,
      hasTouch: true,
    });
    const page360 = await ctx360.newPage();
    await page360.goto('/calcolatore-piano-esame');
    if (await page360.getByTestId('cookie-reject-btn').isVisible()) {
      await page360.getByTestId('cookie-reject-btn').click();
    }
    const hasOverflow360 = await page360.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow360).toBe(false);
    await assertLandingAccessibilityAndTouchTargets(page360);
    await ctx360.close();

    // 5. Verifica /llms.txt (AEO / AI crawler) servito come text/plain con dati e link canonici aggiornati
    const llmsRes = await request.get('/llms.txt');
    expect(llmsRes.status()).toBe(200);
    expect(llmsRes.headers()['content-type']).toContain('text/plain');
    const llmsBody = await llmsRes.text();
    expect(llmsBody).toContain('# Ancora Study');
    expect(llmsBody).toContain('GNU AGPL-3.0-only');
    expect(llmsBody).toContain('€7.90/month');
    expect(llmsBody).toContain('€19 one-time for 90 days');
    expect(llmsBody).toContain('https://ancora.study/calcolatore-piano-esame');
    expect(llmsBody).toContain('https://ancora.study/en/exam-study-plan-calculator');
    expect(llmsBody).toContain('https://ancora.study/convertitore-anki-apkg');
    expect(llmsBody).toContain('https://ancora.study/en/markdown-csv-to-anki-apkg');
    expect(llmsBody).toContain('https://app.ancora.study/demo?lang=en');
    expect(llmsBody).toContain('https://ancora.study/en/notebooklm-alternative');
    expect(llmsBody).toContain('https://ancora.study/alternativa-notebooklm');
  });

  test('ankiConverterTool_it_en_markdownCsv_realApkgZipDownload_darkMode_mobile360', async ({
    page,
    request,
    browser,
  }) => {
    // 1. Linking interno da Home, Footer e guide FSRS + OCR/Anki
    await page.goto('/');
    await expect(page.getByTestId('home-tool-anki-converter')).toHaveAttribute(
      'href',
      '/convertitore-anki-apkg'
    );
    await expect(page.getByTestId('footer-tool-anki-converter')).toHaveAttribute(
      'href',
      '/convertitore-anki-apkg'
    );
    await page.goto('/flashcard-fsrs-da-pdf');
    await expect(page.getByTestId('guide-tool-cta')).toHaveAttribute(
      'href',
      '/convertitore-anki-apkg'
    );

    // 2. Pagina IT: SEO meta, canonical, hreflang, OG PNG, JSON-LD, A11y + touch targets (chiaro e scuro)
    await page.goto('/convertitore-anki-apkg');
    await expect(page.locator('h1')).toContainText('Convertitore Markdown & CSV in Anki');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/convertitore-anki-apkg'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/markdown-csv-to-anki-apkg'
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/markdown-csv-to-anki-apkg'
    );
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://ancora.study/guides/anki-converter-it.png'
    );
    const visualIt = await request.get('/guides/anki-converter-it.png');
    expect(visualIt.status()).toBe(200);
    expect(visualIt.headers()['content-type']).toContain('image/png');

    const jsonLdTypes = await page.evaluate(() => {
      const raw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '[]';
      return (JSON.parse(raw) as Array<{ '@type'?: string }>).map((e) => e['@type']);
    });
    expect(jsonLdTypes).toEqual(
      expect.arrayContaining(['WebApplication', 'BreadcrumbList', 'FAQPage'])
    );

    if (await page.getByTestId('cookie-reject-btn').isVisible()) {
      await page.getByTestId('cookie-reject-btn').click();
    }

    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);
    const hasOverflowIt = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflowIt).toBe(false);

    // Verifica anteprima iniziale precompilata (4 note -> 5 carte Anki con Cloze c1+c2)
    await expect(page.getByTestId('anki-kpi-notes')).toHaveText('4');
    await expect(page.getByTestId('anki-kpi-cards')).toHaveText('5');
    await expect(page.getByTestId('anki-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=it'
    );

    // Preset CSV Excel italiano (;)
    await page.getByTestId('anki-preset-csv_excel').click();
    await expect(page.getByTestId('anki-csv-options')).toBeVisible();
    await expect(page.getByTestId('anki-detected-pill')).toContainText('punto e virgola');
    await expect(page.getByTestId('anki-kpi-notes')).toHaveText('3');

    // Upload file locale .csv tramite #anki-file-input (100% browser)
    await page.getByTestId('anki-file-input').setInputFiles({
      name: 'vocaboli.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        '\uFEFFFronte;Retro;Tag\n"Cos’è FSRS?";"Spaced repetition moderno";studio\n"Cloze {{c1::uno}} e {{c2::due}}";"Nota";cloze\n',
        'utf8'
      ),
    });
    await expect(page.getByTestId('anki-kpi-notes')).toHaveText('2');
    await expect(page.getByTestId('anki-kpi-cards')).toHaveText('3');

    // Download reale .apkg -> verifica firma ZIP PK\x03\x04 e presenza collection.anki2 + media
    const [apkgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('anki-download-apkg').click(),
    ]);
    expect(apkgDownload.suggestedFilename()).toMatch(/\.apkg$/);
    const apkgStream = await apkgDownload.createReadStream();
    expect(apkgStream).not.toBeNull();
    const apkgChunks: Buffer[] = [];
    for await (const ch of apkgStream!) {
      apkgChunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    }
    const apkgBuf = Buffer.concat(apkgChunks);
    expect(apkgBuf.subarray(0, 4).toString('binary')).toBe('PK\x03\x04');
    expect(apkgBuf.includes(Buffer.from('collection.anki2'))).toBe(true);
    expect(apkgBuf.includes(Buffer.from('SQLite format 3\0'))).toBe(true);
    expect(apkgBuf.includes(Buffer.from('media'))).toBe(true);

    // Download reale .tsv -> verifica direttive Anki 2.1.54+ (#tags column:5)
    const [tsvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('anki-download-tsv').click(),
    ]);
    expect(tsvDownload.suggestedFilename()).toMatch(/\.tsv$/);
    const tsvStream = await tsvDownload.createReadStream();
    const tsvChunks: Buffer[] = [];
    for await (const ch of tsvStream!) {
      tsvChunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    }
    const tsvText = Buffer.concat(tsvChunks).toString('utf8');
    expect(tsvText).toContain('#separator:tab');
    expect(tsvText).toContain('#tags column:5');

    // Tema scuro IT -> 0 violazioni WCAG 2.1 AA
    await page.getByTestId('theme-toggle').click();
    await assertLandingAccessibilityAndTouchTargets(page);

    // 3. Switch lingua bidirezionale IT -> EN (/en/markdown-csv-to-anki-apkg)
    await page.getByTestId('locale-switch').click();
    await expect(page).toHaveURL(/\/en\/markdown-csv-to-anki-apkg$/);
    await expect(page.locator('h1')).toContainText('Free Markdown & CSV to Anki');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://ancora.study/en/markdown-csv-to-anki-apkg'
    );
    const visualEn = await request.get('/guides/anki-converter-en.png');
    expect(visualEn.status()).toBe(200);
    expect(visualEn.headers()['content-type']).toContain('image/png');
    await expect(page.getByTestId('anki-kpi-notes')).toHaveText('4');
    await expect(page.getByTestId('anki-demo-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/demo?lang=en'
    );
    const hasOverflowEn = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflowEn).toBe(false);
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    // 4. Verifica 360 px mobile (NF-30)
    const ctx360 = await browser.newContext({
      viewport: { width: 360, height: 800 },
      isMobile: true,
      hasTouch: true,
    });
    const page360 = await ctx360.newPage();
    await page360.goto('/convertitore-anki-apkg');
    if (await page360.getByTestId('cookie-reject-btn').isVisible()) {
      await page360.getByTestId('cookie-reject-btn').click();
    }
    const hasOverflow360 = await page360.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow360).toBe(false);
    await assertLandingAccessibilityAndTouchTargets(page360);
    await ctx360.close();
  });
});
