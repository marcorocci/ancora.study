import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const WEBP_1X1 = Buffer.from(
  'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=',
  'base64'
);

test.describe('Fase 2 — Libreria, Caricamento, Tag e Scheda Libro (Mobile 390px & Desktop 1280px)', () => {
  test('F_10_to_F_15_NF_30_NF_31_uploadTagFilterEditMetadataAndDeleteWithZeroAxeViolations', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    interface MockTag {
      id: string;
      name: string;
      documentCount: number;
    }

    interface MockDoc {
      id: string;
      title: string;
      author: string | null;
      language: string;
      originalFormat: string;
      renderKind: string;
      category: string;
      hasCover: boolean;
      sizeBytes: number;
      pageCount: number | null;
      progress: number;
      status: string;
      error: string | null;
      tags: Array<{ id: string; name: string }>;
      lastOpenedAt: string | null;
      createdAt: string;
    }

    let storageUsed = 0;
    const tags: MockTag[] = [];
    let docs: MockDoc[] = [];

    await page.route('https://garage.local/**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          ETag: '"etag-e2e-1"',
          'Access-Control-Expose-Headers': 'ETag',
          'Access-Control-Allow-Origin': '*',
        },
        body: '',
      });
    });

    await page.route('**/api/v1/**', async (route) => {
      const reqUrl = new URL(route.request().url());
      const path = reqUrl.pathname;
      const method = route.request().method();

      if (path === '/api/v1/auth/csrf') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
        });
        return;
      }

      if (path === '/api/v1/me') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: '00000000-0000-0000-0000-000000000055',
            email: 'marco@esempio.it',
            displayName: 'Marco',
            emailVerified: true,
            locale: 'it',
            role: 'user',
            plan: 'free',
            storageUsedBytes: storageUsed,
            storageQuotaBytes: 2 * 1024 * 1024 * 1024,
            videoUsedBytes: 0,
            videoQuotaBytes: 5 * 1024 * 1024 * 1024,
            onboardingCompleted: true,
            googleLinked: false,
            createdAt: '2026-11-18T00:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/settings') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ reminderPush: false, reminderEmail: false }),
        });
        return;
      }

      if (path === '/api/v1/tags' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(tags),
        });
        return;
      }

      if (path === '/api/v1/tags' && method === 'POST') {
        const body = route.request().postDataJSON() as { name: string };
        const created: MockTag = {
          id: `tag-${tags.length + 1}`,
          name: body.name,
          documentCount: 0,
        };
        tags.push(created);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
        return;
      }

      if (path === '/api/v1/uploads' && method === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            uploadId: 'upload-e2e-1',
            partSizeBytes: 5_242_880,
            totalParts: 1,
            resumed: false,
            completedParts: [],
            remainingParts: [{ partNumber: 1, url: 'https://garage.local/upload-part-1' }],
            expiresAt: '2026-11-19T00:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/uploads/upload-e2e-1/complete' && method === 'POST') {
        storageUsed += 4096;
        const newDoc: MockDoc = {
          id: 'doc-e2e-1',
          title: 'Dispensa di Fisica',
          author: 'Enrico Fermi',
          language: 'it',
          originalFormat: 'pdf',
          renderKind: 'pdf',
          category: 'document',
          hasCover: true,
          sizeBytes: 4096,
          pageCount: 12,
          progress: 0,
          status: 'ready',
          error: null,
          tags: [],
          lastOpenedAt: null,
          createdAt: '2026-11-18T08:00:00Z',
        };
        docs.push(newDoc);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(newDoc),
        });
        return;
      }

      if (path === '/api/v1/documents' && method === 'GET') {
        const q = (reqUrl.searchParams.get('q') ?? '').toLowerCase();
        const tagFilters = reqUrl.searchParams.getAll('tag');
        const filtered = docs.filter((d) => {
          const matchesQ =
            !q || d.title.toLowerCase().includes(q) || (d.author ?? '').toLowerCase().includes(q);
          const matchesTags =
            tagFilters.length === 0 ||
            tagFilters.every((tid) => d.tags.some((tg) => tg.id === tid));
          return matchesQ && matchesTags;
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: filtered,
            nextCursor: null,
            totalCount: filtered.length,
          }),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-e2e-1/cover' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'image/webp',
          body: WEBP_1X1,
        });
        return;
      }

      if (path === '/api/v1/documents/doc-e2e-1' && method === 'GET') {
        const found = docs.find((d) => d.id === 'doc-e2e-1');
        await route.fulfill({
          status: found ? 200 : 404,
          contentType: 'application/json',
          body: JSON.stringify(found ?? { status: 404, code: 'document-not-found' }),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-e2e-1' && method === 'PATCH') {
        const patch = route.request().postDataJSON() as Partial<MockDoc>;
        docs = docs.map((d) => (d.id === 'doc-e2e-1' ? { ...d, ...patch } : d));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(docs[0]),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-e2e-1/tags' && method === 'PUT') {
        const body = route.request().postDataJSON() as { tagIds: string[] };
        const assigned = tags
          .filter((tg) => body.tagIds.includes(tg.id))
          .map((tg) => ({ id: tg.id, name: tg.name }));
        docs = docs.map((d) => (d.id === 'doc-e2e-1' ? { ...d, tags: assigned } : d));
        for (const tg of tags) {
          tg.documentCount = body.tagIds.includes(tg.id) ? 1 : 0;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(docs[0]),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-e2e-1' && method === 'DELETE') {
        docs = [];
        storageUsed = 0;
        await route.fulfill({ status: 204 });
        return;
      }

      await route.fulfill({ status: 204 });
    });

    const assertTouchTargetsAndAxe = async () => {
      const boxes = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('a, button, input, select'));
        return els
          .filter((el) => {
            const style = window.getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return (
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              !el.classList.contains('sr-only') &&
              rect.width > 0 &&
              rect.height > 0
            );
          })
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              tag: el.tagName.toLowerCase(),
              label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30),
              width: r.width,
              height: r.height,
            };
          });
      });

      expect(boxes.length).toBeGreaterThan(0);
      for (const b of boxes) {
        expect(b.height, `Altezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
        expect(b.width, `Larghezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
      }

      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations).toEqual([]);
    };

    // 1. Libreria vuota -> Carica un PDF via multipart S3 (F-10, F-11)
    await page.goto('/library');
    await expect(page.getByText('La tua libreria è vuota')).toBeVisible();
    await assertTouchTargetsAndAxe();

    await page.getByRole('button', { name: 'Aggiungi il primo contenuto' }).click();
    await expect(page.getByRole('dialog', { name: 'Aggiungi alla libreria' })).toBeVisible();

    await page.getByTestId('library-file-input').setInputFiles({
      name: 'Dispensa di Fisica.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7 sample'),
    });

    await expect(page.getByText('Dispensa di Fisica')).toBeVisible();
    await assertTouchTargetsAndAxe();

    // 2. Commuta vista lista / griglia (F-13)
    await page.getByRole('button', { name: 'Vista a elenco' }).click();
    await assertTouchTargetsAndAxe();
    await page.getByRole('button', { name: 'Vista a griglia' }).click();

    // 3. Crea un tag personale (F-14)
    await page.getByRole('button', { name: 'Gestisci tag' }).click();
    await page.getByPlaceholder(/Nuovo tag/).fill('Esame');
    await page.getByRole('button', { name: 'Crea' }).click();
    await expect(page.getByRole('dialog').getByText('# Esame')).toBeVisible();
    await assertTouchTargetsAndAxe();
    await page.getByRole('button', { name: 'Chiudi' }).click();

    // 4. Apre la scheda dettaglio libro (/documents/doc-e2e-1) dal pulsante «Dettagli» (F-12, F-65)
    await expect(page.getByRole('link', { name: /Dispensa di Fisica/ })).toHaveAttribute(
      'href',
      '/read/doc-e2e-1'
    );
    await page.getByTestId('library-details-link-doc-e2e-1').click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Dispensa di Fisica' })
    ).toBeVisible();
    await assertTouchTargetsAndAxe();

    // 5. Assegna tag # Esame e modifica titolo/lingua (F-12, F-14, NF-34)
    await page.getByRole('button', { name: '+ Tag' }).click();
    await page.getByRole('checkbox', { name: '# Esame' }).click();
    await assertTouchTargetsAndAxe();
    await page.getByRole('button', { name: 'Applica tag' }).click();
    await expect(page.locator('main').getByText('# Esame')).toBeVisible();

    await page.getByRole('button', { name: 'Modifica scheda' }).click();
    await page.getByLabel('Titolo').fill('Lezioni di Fisica Quantistica');
    await page.getByRole('button', { name: 'Salva modifiche' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Lezioni di Fisica Quantistica' })
    ).toBeVisible();

    // 6. Verifica WCAG AA anche in tema scuro sulla scheda dettaglio (NF-31, NF-33)
    await page.getByRole('link', { name: 'Profilo' }).click();
    await page.getByRole('button', { name: 'Scuro' }).click();
    await page.getByRole('link', { name: 'Libreria' }).click();
    await expect(page.getByRole('link', { name: /Lezioni di Fisica Quantistica/ })).toBeVisible();
    await assertTouchTargetsAndAxe();
    await page.getByTestId('library-details-link-doc-e2e-1').click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Lezioni di Fisica Quantistica' })
    ).toBeVisible();
    await assertTouchTargetsAndAxe();

    // 7. Elimina il libro con conferma e verifica ritorno a libreria vuota (F-15)
    await page.getByRole('button', { name: 'Elimina' }).click();
    await page.getByRole('button', { name: 'Sì, elimina definitivamente' }).click();
    await expect(page.getByText('La tua libreria è vuota')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
