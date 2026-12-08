import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

function createPdfBuffer(): Buffer {
  const stream1 =
    'BT /F1 18 Tf 50 760 Td (Capitolo 1 La legge di Ohm V uguale R per I) Tj ET';
  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: `<< /Length ${Buffer.byteLength(stream1, 'ascii')} >>\nstream\n${stream1}\nendstream`,
  };
  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [0];
  for (let i = 1; i <= 5; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range');
}

async function assertAccessible(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const undersized = await page.evaluate(() => {
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('a, button, input, select'))) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || el.classList.contains('sr-only')) {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        continue;
      }
      if (r.height < 43.5 || r.width < 43.5) {
        bad.push(`${el.tagName}:${(el.textContent ?? el.getAttribute('aria-label') ?? '').trim().slice(0, 24)}(${Math.round(r.width)}x${Math.round(r.height)})`);
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);
}

test.describe('Fase 19 — Crediti AI di prova nel lettore (F-190..F-193, NF-30..NF-33)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`F190_F192_NF30_NF31_freeVerifiedUserUsesTrialAndSeesExhaustedBanner_${theme}`, async ({
      page,
      viewport,
    }) => {
      const consoleErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));

      const pdfBuf = createPdfBuffer();
      const pdfServer = createServer((req: IncomingMessage, res: ServerResponse) => {
        setCorsHeaders(res);
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(pdfBuf.byteLength));
        res.statusCode = 200;
        res.end(pdfBuf);
      });
      await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', () => resolve()));
      const pdfUrl = `http://127.0.0.1:${(pdfServer.address() as AddressInfo).port}/ohm.pdf`;

      let trialUsedPercent = 20;
      let trialExhausted = false;
      const savedArtifacts: Array<Record<string, unknown>> = [];

      try {
        await page.addInitScript((tMode) => {
          window.localStorage.setItem('ancora.locale', 'it');
          window.localStorage.setItem('ancora.theme', tMode);
        }, theme);

        await page.route('**/api/v1/**', async (route) => {
          const req = route.request();
          const url = new URL(req.url());
          const path = url.pathname;
          const method = req.method();
          const json = (body: unknown, status = 200) =>
            route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

          if (path === '/api/v1/auth/csrf') {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-f19; Path=/' },
              body: JSON.stringify({ token: 'e2e-f19' }),
            });
          }
          if (path === '/api/v1/me') {
            return json({
              id: '00000000-0000-4000-8000-000000000119',
              email: 'trial-e2e@ancora.study',
              displayName: 'Giulia',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              planTier: 'free',
              planExpiresAt: null,
              proAiAvailable: false,
              storageUsedBytes: pdfBuf.byteLength,
              storageQuotaBytes: 2147483648,
              videoUsedBytes: 0,
              videoQuotaBytes: 5368709120,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-12-08T08:00:00Z',
            });
          }
          if (path === '/api/v1/settings') {
            return json({
              locale: 'it',
              readerPrefs: { theme, fontFamily: 'Literata', fontSize: 18, lineHeight: 1.65, margin: 'medium', layout: 'paginated', pdfLayout: 'paginated' },
              defaultProvider: null,
              defaultModel: null,
              desiredRetention: 0.9,
              aiResponseLanguage: 'ui',
              translateTo: 'it',
              aiBillingMode: 'auto',
            });
          }
          if (path === '/api/v1/ai/keys') {
            return json({
              keys: [],
              defaultProvider: null,
              defaultModel: null,
              proIncludedAvailable: false,
              proTranscriptionAvailable: false,
              aiBillingMode: 'auto',
              trialAiAvailable: !trialExhausted,
              trialDefaultModel: 'openai/gpt-4o-mini',
              trialModels: trialExhausted
                ? []
                : [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', provider: 'trial', inputCostPerMillionUsd: 0.15, outputCostPerMillionUsd: 0.6 }],
              trialBudget: {
                enabled: true,
                status: trialExhausted ? 'exhausted' : 'available',
                budgetMicros: 150000,
                spentMicros: trialExhausted ? 150000 : 30000,
                reservedMicros: 0,
                remainingMicros: trialExhausted ? 0 : 120000,
                usedPercent: trialUsedPercent,
                actionsUsed: trialExhausted ? 10 : 2,
                dailyActionsLimit: 20,
                dailyActionsUsed: 2,
                exhausted: trialExhausted,
              },
              proCheckoutEnabled: true,
            });
          }
          if (path === '/api/v1/ai/models') {
            return json({
              provider: 'trial',
              models: [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', provider: 'trial', inputCostPerMillionUsd: 0.15, outputCostPerMillionUsd: 0.6 }],
            });
          }
          if (path === '/api/v1/documents/doc-ohm-f19') {
            return json({
              id: 'doc-ohm-f19',
              title: 'Legge di Ohm',
              author: 'Fisica I',
              language: 'it',
              originalFormat: 'pdf',
              renderKind: 'pdf',
              status: 'ready',
              pageCount: 1,
              sizeBytes: pdfBuf.byteLength,
              hasCover: false,
              tags: [],
              createdAt: '2026-12-08T08:00:00Z',
              updatedAt: '2026-12-08T08:00:00Z',
            });
          }
          if (path === '/api/v1/documents/doc-ohm-f19/content-url') {
            return json({
              url: pdfUrl,
              mimeType: 'application/pdf',
              sizeBytes: pdfBuf.byteLength,
              expiresInSeconds: 300,
            });
          }
          if (path === '/api/v1/documents/doc-ohm-f19/position') {
            return json({
              documentId: 'doc-ohm-f19',
              locator: { kind: 'pdf', page: 1 },
              progress: 1,
              updatedAt: '2026-12-08T08:00:00Z',
            });
          }
          if (path === '/api/v1/documents/doc-ohm-f19/toc' && method === 'PUT') {
            return route.fulfill({ status: 204, body: '' });
          }
          if (path === '/api/v1/documents/doc-ohm-f19/studio/artifacts' && method === 'GET') {
            return json(savedArtifacts);
          }
          if (path === '/api/v1/documents/doc-ohm-f19/studio/generate' && method === 'POST') {
            trialUsedPercent = 100;
            trialExhausted = true;
            const art = {
              id: 'art-ohm-1',
              documentId: 'doc-ohm-f19',
              kind: 'summary',
              title: 'Sintesi Legge di Ohm',
              rangeMode: 'page',
              rangeLabel: 'p. 1',
              rangeStart: 1,
              rangeEnd: 1,
              createdAt: '2026-12-08T10:00:00Z',
              provider: 'trial',
              model: 'openai/gpt-4o-mini',
              wordCount: 15,
              inputTokens: 80,
              outputTokens: 60,
              payload: { title: 'Sintesi Legge di Ohm', overview: 'V = R · I', keyPoints: ['I = V / R'], sections: [] },
            };
            savedArtifacts.unshift(art);
            return json({
              kind: 'summary',
              artifact: art,
              proposedCards: [],
              provider: 'trial',
              model: 'openai/gpt-4o-mini',
              responseLanguage: 'it',
              wordCount: 15,
              inputTokens: 80,
              outputTokens: 60,
            });
          }
          if (
            path === '/api/v1/documents/doc-ohm-f19/highlights' ||
            path === '/api/v1/documents/doc-ohm-f19/notes' ||
            path === '/api/v1/cards' ||
            path === '/api/v1/exams'
          ) {
            return json([]);
          }
          if (path.endsWith('/bookmarks') || path.endsWith('/projects')) {
            return json([]);
          }
          return json({});
        });

        await page.goto('/read/doc-ohm-f19');
        await expect(page.getByTestId('pdf-reader-viewport')).toHaveAttribute(
          'data-first-page-ready',
          'true',
          { timeout: 15_000 }
        );
        const isMobile = (viewport?.width ?? 1280) < 1024;
        if (isMobile) {
          const studioBtn = page.getByTestId('reader-ai-button');
          await expect(studioBtn).toBeVisible({ timeout: 15_000 });
          await studioBtn.click();
        }

        // 1) Utente Free senza chiave BYOK vede barra prova AI (80% residuo) e pulsanti abilitati
        await expect(page.getByTestId('studio-trial-bar')).toContainText('80%');
        const summaryBtn = page.getByTestId('studio-gen-summary');
        await expect(summaryBtn).toBeEnabled();
        await assertAccessible(page);

        // 2) Genera riassunto -> onRefreshAiKeys aggiorna subito allo stato esaurito con CTA Passa a Pro + Profilo
        await summaryBtn.click();
        await page.getByTestId('studio-tool-confirm-generate').click();

        await expect(page.getByTestId('ai-no-key-banner')).toContainText('Prova AI gratuita completata');
        await expect(page.getByRole('link', { name: 'Passa a Pro' })).toBeVisible();
        await assertAccessible(page);
        expect(consoleErrors).toEqual([]);
      } finally {
        await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
      }
    });
  }
});
