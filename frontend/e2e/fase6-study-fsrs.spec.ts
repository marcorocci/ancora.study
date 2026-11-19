import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Length, Content-Range, ETag'
  );
}

async function createManzoniEpubBuffer(): Promise<Buffer> {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add('mimetype', new TextReader('application/epub+zip'), {
    level: 0,
    useWebWorkers: false,
  });
  await writer.add(
    'META-INF/container.xml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/content.opf',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="uid">urn:uuid:f6-manzoni-epub</dc:identifier>
          <dc:title>I promessi sposi</dc:title>
          <dc:creator>Alessandro Manzoni</dc:creator>
          <dc:language>it</dc:language>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="c1"/>
        </spine>
      </package>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/nav.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <body>
          <nav epub:type="toc" id="toc">
            <ol><li><a href="ch1.xhtml">Capitolo I</a></li></ol>
          </nav>
        </body>
      </html>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/ch1.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml" lang="it">
        <head><title>Capitolo I</title></head>
        <body>
          <h1>Capitolo I</h1>
          <p id="p-adda">Quel ramo del lago di Como, e <em id="em-ponte">il ponte che congiunge le due rive</em>, segna il punto in cui l'Adda rincomincia.</p>
        </body>
      </html>`),
    { useWebWorkers: false }
  );
  const bytes = await writer.close();
  return Buffer.from(bytes);
}

async function assertAxeWcagAA(page: Page): Promise<void> {
  const axe = await new AxeBuilder({ page })
    .exclude('[data-testid="ebook-sandbox-iframe"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
}

interface MockStoredCard {
  id: string;
  documentId: string;
  documentTitle: string;
  highlightId: string | null;
  type: 'qa' | 'cloze';
  front: string;
  back: string;
  originQuote: string;
  locator: Record<string, unknown>;
  locationLabel: string;
  due: string;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: string;
  createdAt: string;
  updatedAt: string;
}

test.describe('Fase 6 — Studio, Flashcard in 2 tocchi, 20 Carte Intercalate FSRS, Apri nel Libro e Coda Offline', () => {
  test('F_50_to_F_57_NF_25_NF_31_twoTapCardCreationTwentyInterleavedCardsOpenInBookOfflineSyncAndWcagAA', async ({
    page,
  }) => {
    const epubBuffer = await createManzoniEpubBuffer();
    const rangeServer = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      const rangeHeader = req.headers.range;
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [s, e] = rangeHeader.replace('bytes=', '').split('-');
        const start = Number.parseInt(s ?? '0', 10);
        const end = e ? Math.min(epubBuffer.length - 1, Number.parseInt(e, 10)) : epubBuffer.length - 1;
        const slice = epubBuffer.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${epubBuffer.length}`);
        res.setHeader('Content-Length', String(slice.length));
        res.setHeader('Content-Type', 'application/epub+zip');
        res.end(slice);
        return;
      }
      res.statusCode = 200;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(epubBuffer.length));
      res.setHeader('Content-Type', 'application/epub+zip');
      res.end(epubBuffer);
    });

    await new Promise<void>((resolve) => rangeServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (rangeServer.address() as AddressInfo).port;
    const signedEpubUrl = `http://127.0.0.1:${port}/manzoni.epub`;

    // Prepara 19 carte esistenti (9 su Libro A + 10 su Libro B); la 20ª sul Libro A verrà creata in 2 tocchi dal lettore!
    const storedCards: MockStoredCard[] = [];
    for (let i = 1; i <= 9; i++) {
      storedCards.push({
        id: `card-a-${i}`,
        documentId: 'book-manzoni',
        documentTitle: 'I promessi sposi',
        highlightId: null,
        type: 'qa',
        front: `Domanda Manzoni #${i}`,
        back: `Risposta Manzoni #${i}`,
        originQuote: `Passaggio Manzoni #${i}`,
        locator: { kind: 'ebook', cfi: 'epubcfi(/6/4!/4/2/2)', chapterTitle: 'Capitolo I' },
        locationLabel: 'Capitolo I',
        due: '2026-11-19T08:00:00Z',
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        state: 'new',
        createdAt: '2026-11-19T08:00:00Z',
        updatedAt: '2026-11-19T08:00:00Z',
      });
    }
    for (let i = 1; i <= 10; i++) {
      storedCards.push({
        id: `card-b-${i}`,
        documentId: 'book-austen',
        documentTitle: 'Pride and Prejudice',
        highlightId: null,
        type: 'cloze',
        front: `It is a truth {{c1::universally}} acknowledged #${i}`,
        back: `universally #${i}`,
        originQuote: `It is a truth universally acknowledged #${i}`,
        locator: { kind: 'ebook', cfi: 'epubcfi(/6/4!/4/2/2)', chapterTitle: 'Chapter 1' },
        locationLabel: 'Chapter 1',
        due: '2026-11-19T08:00:00Z',
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        state: 'new',
        createdAt: '2026-11-19T08:00:00Z',
        updatedAt: '2026-11-19T08:00:00Z',
      });
    }

    let reviewedCardDocOrder: string[] = [];
    let offlineSyncedReviews = 0;

    try {
      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-csrf; Path=/' },
            body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-0000-0000-000000000006',
              email: 'marco@ancora.study',
              displayName: 'Marco',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 4096,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-11-19T08:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/settings') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              locale: 'it',
              readerPrefs: {},
              desiredRetention: 0.9,
              aiResponseLanguage: 'ui',
              translateTo: 'it',
              timezone: 'Europe/Rome',
              reminderTime: '20:30:00',
              reminderPush: true,
              reminderEmail: false,
            }),
          });
          return;
        }
        if (path === '/api/v1/tags') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([
              { id: 'tag-esame', name: 'Esame Letteratura', documentCount: 2 },
            ]),
          });
          return;
        }
        if (path === '/api/v1/ai/keys') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
          });
          return;
        }
        if (path === '/api/v1/documents/book-manzoni') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'book-manzoni',
              title: 'I promessi sposi',
              author: 'Alessandro Manzoni',
              language: 'it',
              originalFormat: 'epub',
              renderKind: 'ebook',
              category: 'book',
              hasCover: false,
              sizeBytes: epubBuffer.length,
              pageCount: null,
              progress: 0.05,
              cardCount: storedCards.filter((c) => c.documentId === 'book-manzoni').length,
              status: 'ready',
              error: null,
              tags: [{ id: 'tag-esame', name: 'Esame Letteratura' }],
              lastOpenedAt: '2026-11-19T09:00:00Z',
              createdAt: '2026-11-19T08:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/book-manzoni/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: signedEpubUrl,
              renderKind: 'ebook',
              originalFormat: 'epub',
              sizeBytes: epubBuffer.length,
              expiresAt: '2026-11-19T12:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/book-manzoni/position') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ documentId: 'book-manzoni', locator: null, progress: 0 }),
          });
          return;
        }
        if (
          path === '/api/v1/documents/book-manzoni/highlights' ||
          path === '/api/v1/documents/book-manzoni/notes'
        ) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/cards' && method === 'GET') {
          const docFilter = url.searchParams.get('document');
          const filtered = docFilter
            ? storedCards.filter((c) => c.documentId === docFilter)
            : storedCards;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(filtered),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-19T10:00:00Z',
              hasMore: false,
              highlights: [],
              notes: [],
              positions: [],
              cards: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'POST') {
          const body = JSON.parse(req.postData() ?? '{}') as {
            operations?: Array<{
              opId: string;
              entity: string;
              action: string;
              entityId?: string;
              documentId?: string;
              payload?: Record<string, unknown>;
            }>;
          };
          const ops = body.operations ?? [];
          const touchedCards: MockStoredCard[] = [];
          for (const op of ops) {
            if (op.entity === 'card' && op.action === 'upsert' && op.entityId && op.payload) {
              const created: MockStoredCard = {
                id: op.entityId,
                documentId: op.documentId ?? 'book-manzoni',
                documentTitle: 'I promessi sposi',
                highlightId: null,
                type: (op.payload.type as 'qa' | 'cloze') ?? 'cloze',
                front: String(op.payload.front ?? ''),
                back: String(op.payload.back ?? ''),
                originQuote: String(op.payload.originQuote ?? ''),
                locator: (op.payload.locator as Record<string, unknown>) ?? {
                  kind: 'ebook',
                  cfi: 'epubcfi(/6/4!/4/2/2)',
                },
                locationLabel: 'Capitolo I',
                due: '2026-11-19T08:00:00Z',
                elapsedDays: 0,
                scheduledDays: 0,
                reps: 0,
                lapses: 0,
                state: 'new',
                createdAt: '2026-11-19T09:00:00Z',
                updatedAt: '2026-11-19T09:00:00Z',
              };
              storedCards.unshift(created);
              touchedCards.push(created);
            } else if (op.entity === 'review' && op.entityId) {
              offlineSyncedReviews += 1;
              const found = storedCards.find((c) => c.id === op.entityId);
              if (found) {
                found.due = '2026-11-23T10:00:00Z';
                found.reps += 1;
                reviewedCardDocOrder.push(found.documentId);
                touchedCards.push(found);
              }
            }
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-19T10:05:00Z',
              appliedOpIds: ops.map((o) => o.opId),
              highlights: [],
              notes: [],
              positions: [],
              cards: touchedCards,
            }),
          });
          return;
        }
        if (path === '/api/v1/review/stats') {
          const dueManzoni = storedCards.filter(
            (c) => c.documentId === 'book-manzoni' && c.due.startsWith('2026-11-19')
          ).length;
          const dueAusten = storedCards.filter(
            (c) => c.documentId === 'book-austen' && c.due.startsWith('2026-11-19')
          ).length;
          const last30Days = Array.from({ length: 30 }, (_, idx) => ({
            date: new Date(Date.UTC(2026, 9, 20 + idx)).toISOString().slice(0, 10),
            count: idx === 29 ? reviewedCardDocOrder.length : idx % 4 === 0 ? 0 : 8,
          }));
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              dueTodayCount: dueManzoni + dueAusten,
              totalCardsCount: storedCards.length,
              estimatedMinutes: 7,
              dueDocumentCount: (dueManzoni > 0 ? 1 : 0) + (dueAusten > 0 ? 1 : 0),
              reviewedLast30Days: 120 + reviewedCardDocOrder.length,
              byDocument: [
                {
                  documentId: 'book-manzoni',
                  title: 'I promessi sposi',
                  hasCover: false,
                  renderKind: 'ebook',
                  totalCards: storedCards.filter((c) => c.documentId === 'book-manzoni').length,
                  dueCards: dueManzoni,
                },
                {
                  documentId: 'book-austen',
                  title: 'Pride and Prejudice',
                  hasCover: false,
                  renderKind: 'ebook',
                  totalCards: storedCards.filter((c) => c.documentId === 'book-austen').length,
                  dueCards: dueAusten,
                },
              ],
              last30Days,
            }),
          });
          return;
        }
        if (path === '/api/v1/review/queue') {
          const dueA = storedCards.filter(
            (c) => c.documentId === 'book-manzoni' && c.due.startsWith('2026-11-19')
          );
          const dueB = storedCards.filter(
            (c) => c.documentId === 'book-austen' && c.due.startsWith('2026-11-19')
          );
          const interleaved: MockStoredCard[] = [];
          const maxLen = Math.max(dueA.length, dueB.length);
          for (let i = 0; i < maxLen; i++) {
            if (dueA[i]) interleaved.push(dueA[i]!);
            if (dueB[i]) interleaved.push(dueB[i]!);
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              dueTotal: interleaved.length,
              estimatedMinutes: 7,
              documentCount: 2,
              items: interleaved.map((card) => ({
                card,
                intervals: {
                  againSeconds: 60,
                  hardSeconds: 360,
                  goodSeconds: 86400,
                  easySeconds: 345600,
                },
              })),
            }),
          });
          return;
        }
        if (path.startsWith('/api/v1/review/') && method === 'POST') {
          const cardId = decodeURIComponent(path.replace('/api/v1/review/', ''));
          const found = storedCards.find((c) => c.id === cardId)!;
          found.due = '2026-11-21T10:00:00Z';
          found.reps += 1;
          reviewedCardDocOrder.push(found.documentId);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              card: found,
              reviewLogId: `rev-${reviewedCardDocOrder.length}`,
              reviewedAt: '2026-11-19T10:00:00Z',
              intervals: {
                againSeconds: 60,
                hardSeconds: 360,
                goodSeconds: 86400,
                easySeconds: 345600,
              },
            }),
          });
          return;
        }
        if (path === '/api/v1/reminders/unsubscribe' && method === 'POST') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ unsubscribed: true }),
          });
          return;
        }

        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 1. Apre il libro nel lettore e crea la 20ª carta in esattamente 2 tocchi dalla selezione (F-51)
      await page.goto('/read/book-manzoni');
      const iframe = page.locator('[data-testid="ebook-sandbox-iframe"]');
      await expect(iframe).toBeVisible();
      await expect
        .poll(async () =>
          iframe.evaluate((el) => {
            const doc = (el as HTMLIFrameElement).contentDocument;
            return doc?.getElementById('em-ponte')?.textContent ?? '';
          })
        )
        .toBe('il ponte che congiunge le due rive');

      await iframe.evaluate((el) => {
        const doc = (el as HTMLIFrameElement).contentDocument!;
        const em = doc.getElementById('em-ponte')!;
        const range = doc.createRange();
        range.selectNodeContents(em);
        const sel = doc.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });

      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      // Tocco 1: Flashcard
      await page.getByTestId('selection-flashcard-button').click();
      // Tocco 2: Salva carta -> ora abbiamo esattamente 20 carte (10 Manzoni + 10 Austen)!
      await page.getByTestId('save-flashcard-button').click();
      await expect.poll(() => storedCards.length).toBe(20);

      // 2. SPEC.md sez. 7: aprendo `/` con carte in scadenza, la schermata iniziale è Studio!
      await page.goto('/');
      await expect(page).toHaveURL(/\/study$/);
      await expect(page.getByText('20 carte da ripassare')).toBeVisible();
      await assertAxeWcagAA(page);

      // 3. Filtra per il tag condiviso "# Esame Letteratura" e avvia la sessione di 20 carte alternate (F-52, F-53)
      await page.getByTestId('study-tag-tag-esame').click();
      await page.getByTestId('study-start-review').click();
      await expect(page).toHaveURL(/\/review\?tag=tag-esame/);
      await expect(page.getByTestId('review-counter')).toHaveText('1 di 20');
      await assertAxeWcagAA(page);

      // Ripassa le prime 19 carte online verificando l'alternanza rigorosa Libro A / Libro B
      for (let idx = 0; idx < 19; idx++) {
        const expectedTitle = idx % 2 === 0 ? 'I promessi sposi' : 'Pride and Prejudice';
        await expect(page.getByTestId('review-card-source')).toContainText(expectedTitle);
        await page.getByTestId('review-show-answer').click();
        if (idx === 0) {
          await assertAxeWcagAA(page);
          await expect(page.getByTestId('review-open-in-book')).toBeVisible();
        }
        const ratingBtn = `review-rate-${(idx % 4) + 1}`;
        await page.getByTestId(ratingBtn).click();
      }

      // 4. Sulla 20ª carta verifica anche la coda offline IndexedDB (NF-25) e il link Apri nel libro (F-54)
      await expect(page.getByTestId('review-counter')).toHaveText('20 di 20');
      await expect(page.getByTestId('review-card-source')).toContainText('Pride and Prejudice');
      await page.getByTestId('review-show-answer').click();

      const openHref = await page.getByTestId('review-open-in-book').getAttribute('href');
      expect(openHref).toContain('/read/book-austen?cfi=');

      // Disattiva la rete per la 20ª risposta, poi la riattiva e verifica il flush su /api/v1/sync
      await page.context().setOffline(true);
      await page.getByTestId('review-rate-3').click();
      await expect(page.getByTestId('review-session-completed')).toBeVisible();

      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(() => offlineSyncedReviews).toBe(1);
      expect(reviewedCardDocOrder).toHaveLength(20);
      for (let i = 0; i < 20; i++) {
        expect(reviewedCardDocOrder[i]).toBe(i % 2 === 0 ? 'book-manzoni' : 'book-austen');
      }

      // 5. Verifica pagina pubblica di disiscrizione promemoria email in 1 tocco (F-57) + WCAG AA
      await page.goto('/unsubscribe-reminders?token=e2e-user.sig');
      await expect(
        page.getByRole('heading', { name: 'Promemoria via email disattivati' })
      ).toBeVisible();
      await assertAxeWcagAA(page);
    } finally {
      await new Promise<void>((resolve) => rangeServer.close(() => resolve()));
    }
  });
});
