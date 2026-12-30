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

async function createAustenEnglishEpubBuffer(): Promise<Buffer> {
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
          <dc:identifier id="uid">urn:uuid:f5-austen-epub</dc:identifier>
          <dc:title>Pride and Prejudice</dc:title>
          <dc:creator>Jane Austen</dc:creator>
          <dc:language>en</dc:language>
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
            <ol><li><a href="ch1.xhtml">Chapter 1</a></li></ol>
          </nav>
        </body>
      </html>`),
    { useWebWorkers: false }
  );
  await writer.add(
    'OEBPS/ch1.xhtml',
    new TextReader(`<?xml version="1.0" encoding="UTF-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml" lang="en">
        <head><title>Chapter 1</title></head>
        <body>
          <h1>Chapter 1</h1>
          <p id="p-austen">It is a truth universally acknowledged, that a single man in possession of a <em id="em-fortune">good fortune</em>, must be in want of a wife.</p>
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

test.describe('Fase 5 — AI con chiave propria (BYOK), Streaming SSE + Stop, Nota e Traduci con Cache', () => {
  test('F_36_F_40_to_F_49_NF_04_NF_11_NF_12_openRouterKeyStreamingExplainSavesNoteTranslatesWithCacheAndNeverLeaksKey', async ({
    page,
  }) => {
    const SECRET_OPENROUTER_KEY = 'sk-or-v1-neverleakthissecret4f2a';
    const consoleLogs: string[] = [];
    const responseBodies: string[] = [];

    page.on('console', (msg) => consoleLogs.push(msg.text()));
    page.on('response', async (res) => {
      if (res.url().includes('/api/v1/')) {
        try {
          responseBodies.push(await res.text());
        } catch {
          // Risposta streaming già consumata
        }
      }
    });

    const epubBuffer = await createAustenEnglishEpubBuffer();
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
    const epubUrl = `http://127.0.0.1:${port}/pride-and-prejudice.epub`;

    const storedKeys: Array<{
      provider: 'openrouter';
      last4: string;
      verifiedAt: string;
      updatedAt: string;
    }> = [];
    const storedHighlights: Array<Record<string, unknown>> = [];
    let translateCalls = 0;
    let aiActionCalls = 0;

    try {
      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-0000-0000-000000000555',
              email: 'marco-f5@esempio.it',
              displayName: 'Marco',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 2048,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-11-19T00:00:00Z',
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
              readerPrefs: {
                layout: 'paginated',
                pdfLayout: 'paginated',
                fontFamily: 'Literata',
                fontSize: 19,
                lineHeight: 1.65,
                margin: 'medium',
                theme: 'light',
              },
              defaultProvider: storedKeys.length > 0 ? 'openrouter' : null,
              defaultModel: storedKeys.length > 0 ? 'openai/gpt-4o-mini' : null,
              desiredRetention: 0.9,
              aiResponseLanguage: 'ui',
              translateTo: 'it',
              timezone: 'Europe/Rome',
              reminderTime: '20:30:00',
              reminderPush: false,
              reminderEmail: false,
            }),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'POST') {
          const body = JSON.parse(req.postData() ?? '{"operations":[]}') as {
            operations?: Array<{
              opId: string;
              entity: string;
              action: string;
              entityId: string;
              documentId?: string;
              payload?: Record<string, unknown>;
            }>;
          };
          const ops = body.operations ?? [];
          for (const op of ops) {
            if (op.entity === 'highlight' && op.action === 'upsert') {
              const p = op.payload ?? {};
              const saved = {
                id: op.entityId,
                documentId: op.documentId ?? 'epub-austen',
                color: p.color ?? 'yellow',
                locator: p.locator ?? {},
                quote: p.quote ?? 'good fortune',
                note: p.note ?? null,
                createdAt: '2026-11-19T10:05:00Z',
                updatedAt: '2026-11-19T10:05:00Z',
              };
              const idx = storedHighlights.findIndex((h) => h.id === saved.id);
              if (idx >= 0) {
                storedHighlights[idx] = saved;
              } else {
                storedHighlights.push(saved);
              }
            }
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-19T10:05:01Z',
              appliedOpIds: ops.map((o) => o.opId),
              highlights: storedHighlights,
              notes: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/sync') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-19T10:00:00Z',
              hasMore: false,
              highlights: storedHighlights,
              notes: [],
              positions: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/ai/keys' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              keys: storedKeys,
              defaultProvider: storedKeys.length > 0 ? 'openrouter' : null,
              defaultModel: storedKeys.length > 0 ? 'openai/gpt-4o-mini' : null,
            }),
          });
          return;
        }
        if (path === '/api/v1/ai/keys/openrouter' && method === 'PUT') {
          const entry = {
            provider: 'openrouter' as const,
            last4: '4f2a',
            verifiedAt: '2026-11-19T10:00:00Z',
            updatedAt: '2026-11-19T10:00:00Z',
          };
          storedKeys.splice(0, storedKeys.length, entry);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(entry),
          });
          return;
        }
        if (path === '/api/v1/ai/models') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              provider: 'openrouter',
              models: [
                {
                  id: 'openai/gpt-4o-mini',
                  name: 'GPT-4o mini (OpenRouter)',
                  provider: 'openrouter',
                  inputCostPerMillionUsd: 0.15,
                  outputCostPerMillionUsd: 0.6,
                },
              ],
            }),
          });
          return;
        }
        if (path === '/api/v1/ai/usage') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              totalRequests: storedKeys.length > 0 ? 1 : 0,
              totalInputTokens: storedKeys.length > 0 ? 84 : 0,
              totalOutputTokens: storedKeys.length > 0 ? 22 : 0,
              byModel:
                storedKeys.length > 0
                  ? [
                      {
                        provider: 'openrouter',
                        model: 'openai/gpt-4o-mini',
                        requestCount: 1,
                        inputTokens: 84,
                        outputTokens: 22,
                      },
                    ]
                  : [],
              recent: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-austen') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'epub-austen',
              title: 'Pride and Prejudice',
              author: 'Jane Austen',
              language: 'en',
              originalFormat: 'epub',
              renderKind: 'ebook',
              sizeBytes: epubBuffer.length,
              pageCount: 1,
              status: 'ready',
              error: null,
              progress: 0.05,
              highlightCount: storedHighlights.length,
              noteCount: 0,
              tags: [],
              lastOpenedAt: '2026-11-19T10:00:00Z',
              createdAt: '2026-11-19T09:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-austen/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: epubUrl,
              expiresInSeconds: 300,
              sizeBytes: epubBuffer.length,
              renderKind: 'ebook',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-austen/position') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ locator: null, progress: 0 }),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-austen/highlights') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(storedHighlights),
          });
          return;
        }
        if (path === '/api/v1/documents/epub-austen/notes') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/highlights' && method === 'POST') {
          const payload = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
          const saved = {
            id: payload.id ?? 'hl-f5-1',
            documentId: 'epub-austen',
            color: payload.color ?? 'yellow',
            locator: payload.locator ?? {},
            quote: payload.quote ?? 'good fortune',
            note: payload.note ?? null,
            createdAt: '2026-11-19T10:05:00Z',
            updatedAt: '2026-11-19T10:05:00Z',
          };
          const idx = storedHighlights.findIndex((h) => h.id === saved.id);
          if (idx >= 0) {
            storedHighlights[idx] = saved;
          } else {
            storedHighlights.push(saved);
          }
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify(saved),
          });
          return;
        }
        if (path === '/api/v1/translate' && method === 'POST') {
          translateCalls += 1;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              translation: 'buona fortuna (patrimonio)',
              definition: null,
              sourceLanguage: 'en',
              targetLanguage: 'it',
              engine: storedKeys.length > 0 ? 'openrouter' : 'libretranslate',
              engineLabel: storedKeys.length > 0 ? 'OpenRouter' : 'LibreTranslate',
              cached: false,
            }),
          });
          return;
        }
        if (path === '/api/v1/ai/actions' && method === 'POST') {
          aiActionCalls += 1;
          const sse = [
            'event:meta\ndata:{"requestId":"req-e2e-1","action":"explain","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"good fortune","chunkCount":1}\n\n',
            'event:delta\ndata:{"delta":"Jane Austen apre il romanzo con ironia: "}\n\n',
            'event:delta\ndata:{"delta":"una grande ricchezza attira subito le famiglie del vicinato."}\n\n',
            'event:done\ndata:{"requestId":"req-e2e-1","inputTokens":84,"outputTokens":22,"status":"succeeded"}\n\n',
          ].join('');
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: sse,
          });
          return;
        }

        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 1. Senza chiave configurata: apre il libro inglese, il pannello AI mostra le azioni disattivate (F-48)
      await page.goto('/read/epub-austen');
      const iframe = page.locator('[data-testid="ebook-sandbox-iframe"]');
      await expect(iframe).toBeVisible();
      await expect
        .poll(async () => {
          return iframe.evaluate((el) => {
            const doc = (el as HTMLIFrameElement).contentDocument;
            return doc?.getElementById('em-fortune')?.textContent ?? '';
          });
        })
        .toBe('good fortune');

      if (!(await page.getByTestId('ai-desktop-sidebar').isVisible())) {
        await page.getByTestId('reader-ai-button').click();
      }
      await expect(page.getByTestId('ai-no-key-banner')).toBeVisible();
      await expect(page.getByTestId('studio-gen-summary')).toBeDisabled();
      await page.getByTestId('studio-tab-tutor').click();
      await expect(page.getByTestId('ai-action-explain')).toBeDisabled();
      await assertAxeWcagAA(page);

      // 2. Va nel Profilo e configura la chiave OpenRouter (F-40, NF-04)
      await page.getByRole('link', { name: /Profilo/i }).click();
      await expect(page.getByTestId('profile-ai-key-openrouter')).toBeVisible();
      await page.getByTestId('profile-ai-key-openrouter').click();
      await page.getByTestId('profile-api-key-input').fill(SECRET_OPENROUTER_KEY);
      await page.getByTestId('profile-save-key-button').click();

      await expect(page.getByTestId('profile-api-key-input')).toHaveCount(0);
      await expect(page.getByText(/Collegata ···4f2a/)).toBeVisible();
      await expect(page.locator('body')).not.toContainText(SECRET_OPENROUTER_KEY);
      await assertAxeWcagAA(page);

      // 3. Riapre il libro inglese, seleziona "good fortune" -> Traduci (con cache, F-36) e Chiedi -> Spiega in streaming (F-42, F-44, NF-11)
      await page.goto('/read/epub-austen');
      await expect
        .poll(async () => {
          return iframe.evaluate((el) => {
            const doc = (el as HTMLIFrameElement).contentDocument;
            return doc?.getElementById('em-fortune')?.textContent ?? '';
          });
        })
        .toBe('good fortune');

      await iframe.evaluate((el) => {
        const doc = (el as HTMLIFrameElement).contentDocument!;
        const em = doc.getElementById('em-fortune')!;
        const range = doc.createRange();
        range.selectNodeContents(em);
        const sel = doc.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });

      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await expect(page.getByTestId('selection-translate-button')).toBeVisible();
      await expect(page.getByTestId('ai-passage-used')).toHaveCount(0);
      expect(translateCalls).toBe(0);

      await page.getByTestId('selection-translate-button').click();
      await expect(page.getByTestId('selection-translation-box')).toContainText(
        'buona fortuna (patrimonio)'
      );
      await expect(page.getByTestId('translation-engine-badge')).toHaveText('OpenRouter');
      expect(translateCalls).toBe(1);

      // Chiude e riclicca Traduci sulla stessa selezione -> servito dalla cache senza nuova chiamata (F-36)
      await page
        .getByTestId('selection-translation-box')
        .getByRole('button', { name: 'Chiudi', exact: true })
        .click();
      await page.getByTestId('selection-translate-button').click();
      await expect(page.getByTestId('selection-translation-box')).toContainText(
        'buona fortuna (patrimonio)'
      );
      expect(translateCalls).toBe(1);

      // Clicca Chiedi -> allega il passaggio nel composer con focus immediato e ZERO chiamate AI automatiche
      await page.getByTestId('selection-ask-ai-button').click();
      await expect(page.getByTestId('ai-passage-used')).toContainText('good fortune');
      await expect(page.getByTestId('ai-question-input')).toBeFocused();
      expect(aiActionCalls).toBe(0);

      // Cliccare nel campo domanda non fa sparire il passaggio allegato
      await page.getByTestId('ai-question-input').click();
      await page.waitForTimeout(220);
      await expect(page.getByTestId('ai-passage-used')).toContainText('good fortune');
      expect(aiActionCalls).toBe(0);

      // Chip «Spiega» compila la casella senza inviare; Invio avvia lo streaming, consuma l'allegato e resta ancorato (F-44, F-45)
      await page.getByTestId('ai-action-explain').click();
      await expect(page.getByTestId('ai-question-input')).not.toHaveValue('');
      expect(aiActionCalls).toBe(0);

      await page.getByTestId('ai-send-question').click();
      await expect(page.getByTestId('ai-stream-output')).toContainText(
        'Jane Austen apre il romanzo con ironia: una grande ricchezza attira subito le famiglie del vicinato.'
      );
      expect(aiActionCalls).toBe(1);
      await expect(page.getByTestId('ai-passage-used')).toHaveCount(0);
      await expect(page.getByTestId('tutor-active-bubble-quote')).toContainText('good fortune');
      await expect(page.getByTestId('tutor-reuse-quote-button')).toBeVisible();
      await assertAxeWcagAA(page);

      await page.getByTestId('ai-save-as-note-button').click();
      await expect(page.getByTestId('ai-save-as-note-button')).toContainText(
        'Salvata nelle note del libro'
      );

      // Chiude eventuale foglio AI su mobile e apre il pannello Sottolineature per verificare la nota salvata (F-45)
      await page.getByRole('button', { name: 'Chiudi il pannello AI' }).first().click();
      await page.getByRole('button', { name: 'Sottolineature e note', exact: true }).click();
      await expect(
        page.getByText(/una grande ricchezza attira subito le famiglie del vicinato/)
      ).toBeVisible();

      // Verifica che la chiave segreta non compaia mai in console né in alcuna risposta (NF-04)
      for (const line of consoleLogs) {
        expect(line).not.toContain(SECRET_OPENROUTER_KEY);
      }
      for (const body of responseBodies) {
        expect(body).not.toContain(SECRET_OPENROUTER_KEY);
      }
    } finally {
      await new Promise<void>((resolve) => rangeServer.close(() => resolve()));
    }
  });
});
