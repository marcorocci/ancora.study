import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

async function assertSeoMetaLengths(page: Page) {
  const { titleLen, descLen, h1Count } = await page.evaluate(() => ({
    titleLen: document.title.trim().length,
    descLen: (
      document.querySelector('meta[name="description"]')?.getAttribute('content') ?? ''
    ).trim().length,
    h1Count: document.querySelectorAll('h1').length,
  }));
  expect(titleLen).toBeGreaterThanOrEqual(30);
  expect(titleLen).toBeLessThanOrEqual(60);
  expect(descLen).toBeGreaterThanOrEqual(110);
  expect(descLen).toBeLessThanOrEqual(155);
  expect(h1Count).toBe(1);
}

async function assertLandingAccessibilityAndTouchTargets(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const undersized = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('a, button, summary, input[type="text"]')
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

    // 4. Verifica CTA dev (:4174 -> :5173/register), JSON-LD Home e Mockup interattivo a 6 tab
    await expect(page.getByTestId('hero-register-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/register'
    );

    const homeJsonLd = await page.evaluate(() => {
      const raw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '[]';
      return JSON.parse(raw) as Array<{ '@type'?: string; sameAs?: string[] }>;
    });
    const homeJsonLdTypes = homeJsonLd.map((entry) => entry['@type']);
    expect(homeJsonLdTypes).toEqual(
      expect.arrayContaining(['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage'])
    );
    const orgSchema = homeJsonLd.find((entry) => entry['@type'] === 'Organization');
    expect(orgSchema?.sameAs).toEqual(
      expect.arrayContaining([
        'https://github.com/marcorocci/ancora.study',
        'https://www.youtube.com/@ancora_study',
      ])
    );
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

    // Tab 4 (Ripasso FSRS & Anki interattivo)
    await page.getByTestId('demo-tab-fsrs').click();
    await page.getByTestId('demo-fsrs-toggle').click();
    await expect(page.locator('#demo-fsrs-answer')).toBeVisible();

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

    // 6. Switch in Inglese (/en/) + verifica localizzazione mappa Tab 3 e accessibilità
    await page.getByTestId('locale-switch').click();
    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.locator('h1')).toContainText('Your book stays at the center.');
    await page.getByTestId('demo-tab-studio').click();
    await expect(page.locator('#demo-panel-studio')).toContainText('Single-Source Shortest Paths');
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    // 7. Pagine legali: Privacy (Titolare Marco Rocci + info@ancora.study), Cookie Policy e Termini
    await page.goto('/privacy');
    await expect(page.locator('h1')).toContainText('Informativa sulla Privacy');
    await expect(page.locator('main')).toContainText('Marco Rocci');
    await expect(page.locator('main')).toContainText('info@ancora.study');
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);

    await page.goto('/cookie-policy');
    await expect(page.locator('h1')).toContainText('Cookie Policy');
    await assertSeoMetaLengths(page);
    await assertLandingAccessibilityAndTouchTargets(page);
    await page.getByTestId('cookie-page-open-prefs').click();
    await expect(page.getByTestId('cookie-banner')).toBeVisible();

    await page.goto('/terms');
    await expect(page.locator('h1')).toContainText('Termini');
    await expect(page.locator('main')).toContainText('Marco Rocci');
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

    // 3. Verifica sitemap.xml (12 pagine editoriali IT + EN) e file chiave IndexNow
    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapBody = await sitemapRes.text();
    for (const pair of guidePairs) {
      expect(sitemapBody).toContain(`https://ancora.study${pair.itPath}`);
      expect(sitemapBody).toContain(`https://ancora.study${pair.enPath}`);
    }
    const locMatches = sitemapBody.match(/<loc>https:\/\/ancora\.study[^<]+<\/loc>/g) ?? [];
    expect(locMatches).toHaveLength(12);

    const indexNowRes = await request.get('/8f3c2a91e4b7d605a2c8f19e3b74d5a0.txt');
    expect(indexNowRes.status()).toBe(200);
    expect((await indexNowRes.text()).trim()).toBe('8f3c2a91e4b7d605a2c8f19e3b74d5a0');
  });
});
