import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Genera in memoria un campione audio leggero (~64 kbps, equivalente al profilo Opus ~48-64 kbps di NF-27,
 * supportato nativamente da Chromium, Firefox e WebKit senza dipendere da codec proprietari di sistema)
 * per testare HTTP 206 Range request e avvio su rete "Slow 3G" entro < 5 s (F-76, F-77, NF-26, NF-27).
 */
function createCompact10sAudioBuffer(): Buffer {
  const sampleRate = 8000;
  const seconds = 15;
  const numSamples = sampleRate * seconds;
  const dataBytes = numSamples; // 8-bit PCM mono = 120 KB per 15 secondi (~64 kbps)
  const buf = Buffer.allocUnsafe(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM
  buf.writeUInt16LE(1, 20);  // AudioFormat = 1
  buf.writeUInt16LE(1, 22);  // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);  // 8-bit
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < sampleRate; i++) {
    buf[44 + i] = Math.round(128 + 40 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  }
  for (let sec = 1; sec < seconds; sec++) {
    buf.copy(buf, 44 + sec * sampleRate, 44, 44 + sampleRate);
  }
  return buf;
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Length, Content-Range, ETag'
  );
}

function streamWithSlow3G(req: IncomingMessage, res: ServerResponse, payload: Buffer): void {
  const RTT_MS = 350;
  const BYTES_PER_TICK = 16384; // ~500 kbps Slow 3G
  const TICK_MS = 260;

  let offset = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const cleanup = () => {
    closed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);

  timer = setTimeout(() => {
    if (closed || res.writableEnded) {
      return;
    }
    res.flushHeaders();
    const pump = () => {
      if (closed || res.writableEnded) {
        return;
      }
      const nextEnd = Math.min(payload.byteLength, offset + BYTES_PER_TICK);
      const chunk = payload.subarray(offset, nextEnd);
      offset = nextEnd;
      if (offset >= payload.byteLength) {
        res.end(chunk);
        return;
      }
      res.write(chunk);
      timer = setTimeout(pump, TICK_MS);
    };
    pump();
  }, RTT_MS);
}

async function assertWcagAndTouchTargets(page: Page): Promise<void> {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const smallTargets = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('a, button, input, select'))
      .filter((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return (
          s.display !== 'none' &&
          s.visibility !== 'hidden' &&
          !el.classList.contains('sr-only') &&
          r.width > 0 &&
          r.height > 0
        );
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          text: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30),
          w: r.width,
          h: r.height,
        };
      })
      .filter((item) => item.w < 43.5 || item.h < 43.5);
  });
  expect(smallTargets).toEqual([]);
}

interface StoredCard {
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

test.describe('Fase 7 — Lezione di 1 ora trascritta, Flashcard a minutaggio + Apri nel video e Slow 3G < 5 s', () => {
  test('F_70_to_F_80_NF_13_NF_26_NF_27_NF_30_NF_31_oneHourLectureTranscriptionCardReviewOpenInVideoAtExactSecondAndSlow3GAudioUnder5s', async ({
    page,
  }) => {
    const audioBuffer = createCompact10sAudioBuffer();
    let slow3GMode = false;

    const mediaRangeServer = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      const total = audioBuffer.byteLength;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'audio/wav');

      const rangeHeader = req.headers.range;
      let slice = audioBuffer;
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [sStr, eStr] = rangeHeader.replace('bytes=', '').split('-');
        const start = Number.parseInt(sStr || '0', 10);
        const end = eStr ? Math.min(total - 1, Number.parseInt(eStr, 10)) : total - 1;
        slice = audioBuffer.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(slice.byteLength));
      } else {
        res.statusCode = 200;
        res.setHeader('Content-Length', String(total));
      }

      if (slow3GMode) {
        streamWithSlow3G(req, res, slice);
      } else {
        res.end(slice);
      }
    });

    await new Promise<void>((resolve) => mediaRangeServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (mediaRangeServer.address() as AddressInfo).port;
    const rangeMediaUrl = `http://127.0.0.1:${port}/lecture-audio.wav`;

    try {
      let transcriptStatus: 'none' | 'pending' | 'ready' = 'none';
      let pollCount = 0;
      let savedPositionMs = 0;
      const cards: StoredCard[] = [];
      const highlights: Array<Record<string, unknown>> = [];

      const ONE_HOUR_SEGMENTS = [
        {
          id: 'seg-0',
          idx: 0,
          startMs: 0,
          endMs: 12_000,
          text: 'Benvenuti a questa lezione completa di sessanta minuti su domanda e offerta.',
        },
        {
          id: 'seg-1',
          idx: 1,
          startMs: 794_000, // 13:14 (o dentro finestra media: testiamo anche 7.000 ms sul file audio e 794.000 ms sulla lezione da 1 ora!)
          endMs: 802_000,
          text: 'Questo punto dove quantità domandata e offerta coincidono si chiama equilibrio di mercato.',
        },
        {
          id: 'seg-2',
          idx: 2,
          startMs: 1_820_000, // 30:20 (secondo blocco di minutaggio NF-24!)
          endMs: 1_835_000,
          text: 'Nella seconda mezzora analizziamo lo spostamento della curva di offerta.',
        },
        {
          id: 'seg-3',
          idx: 3,
          startMs: 3_540_000, // 59:00
          endMs: 3_600_000,
          text: 'Concludiamo la lezione di un ora riepilogando elasticità ed equilibrio.',
        },
      ];

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          return route.fulfill({ status: 200, json: { token: 'csrf-f7' } });
        }
        if (path === '/api/v1/me') {
          return route.fulfill({
            status: 200,
            json: {
              id: 'user-f7',
              email: 'marco@ancora.study',
              displayName: 'Marco',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 0,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 48_000_000,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: true,
              youtubeLinked: true,
              youtubeChannelTitle: 'Canale Universitario Marco',
              transcriptionConsentGranted: transcriptStatus !== 'none',
              createdAt: '2026-11-19T08:00:00Z',
            },
          });
        }
        if (path === '/api/v1/settings') {
          return route.fulfill({
            status: 200,
            json: {
              locale: 'it',
              readerPrefs: {},
              defaultProvider: 'openai',
              defaultModel: 'gpt-4o-mini',
              desiredRetention: 0.9,
              aiResponseLanguage: 'ui',
              translateTo: 'en',
              timezone: 'Europe/Rome',
              reminderTime: '20:30:00',
              reminderPush: false,
              reminderEmail: false,
            },
          });
        }
        if (path === '/api/v1/ai/keys') {
          return route.fulfill({
            status: 200,
            json: {
              keys: [
                {
                  provider: 'openai',
                  last4: '9f2a',
                  verifiedAt: '2026-11-19T08:00:00Z',
                  updatedAt: '2026-11-19T08:00:00Z',
                },
              ],
              defaultProvider: 'openai',
              defaultModel: 'gpt-4o-mini',
            },
          });
        }
        if (path === '/api/v1/tags') {
          return route.fulfill({ status: 200, json: [] });
        }
        if (path === '/api/v1/documents/lecture-1h') {
          return route.fulfill({
            status: 200,
            json: {
              id: 'lecture-1h',
              title: 'Lezione 3 · Domanda e offerta (1 ora)',
              author: 'Prof. Marco',
              language: 'it',
              originalFormat: 'ogg',
              renderKind: 'media',
              category: 'media',
              hasCover: false,
              sizeBytes: 48_000_000,
              pageCount: null,
              progress: savedPositionMs / 3_600_000,
              status: 'ready',
              error: null,
              mediaSource: 'upload',
              durationMs: 3_600_000,
              hasAudioTrack: true,
              hasLowVideo: false,
              transcriptStatus,
              transcriptSource: transcriptStatus === 'ready' ? 'gpt_transcribe' : null,
              tags: [],
              lastOpenedAt: null,
              createdAt: '2026-11-19T08:00:00Z',
            },
          });
        }
        if (path === '/api/v1/documents/lecture-1h/position') {
          if (method === 'PUT') {
            const body = req.postDataJSON() as { locator?: { start_ms?: number } };
            if (typeof body?.locator?.start_ms === 'number') {
              savedPositionMs = body.locator.start_ms;
            }
          }
          return route.fulfill({
            status: 200,
            json: {
              documentId: 'lecture-1h',
              locator: savedPositionMs > 0 ? { kind: 'media', start_ms: savedPositionMs } : null,
              progress: savedPositionMs / 3_600_000,
              updatedAt: '2026-11-19T09:00:00Z',
            },
          });
        }
        if (path === '/api/v1/documents/lecture-1h/highlights') {
          return route.fulfill({ status: 200, json: highlights });
        }
        if (path === '/api/v1/documents/lecture-1h/notes') {
          return route.fulfill({ status: 200, json: [] });
        }
        if (path === '/api/v1/media/lecture-1h/chapters') {
          return route.fulfill({
            status: 200,
            json: {
              documentId: 'lecture-1h',
              chapters: [
                {
                  id: 'ch-1',
                  idx: 0,
                  startMs: 0,
                  endMs: 794_000,
                  title: 'Domanda e offerta',
                  summary: 'Concetti introduttivi.',
                  source: 'ai',
                },
                {
                  id: 'ch-2',
                  idx: 1,
                  startMs: 794_000,
                  endMs: 3_600_000,
                  title: 'Equilibrio',
                  summary: 'Punto di incontro tra domanda e offerta.',
                  source: 'ai',
                },
              ],
            },
          });
        }
        if (path === '/api/v1/media/lecture-1h/content') {
          if (url.searchParams.get('redirect') === 'false') {
            return route.fulfill({
              status: 200,
              json: {
                url: rangeMediaUrl,
                requestedVariant: url.searchParams.get('variant') ?? 'audio',
                resolvedVariant: 'audio',
                contentType: 'audio/wav',
                durationMs: 10_000,
                expiresAt: '2026-11-19T12:00:00Z',
              },
            });
          }
          // WebKit in Playwright non consente route.fulfill con status 302:
          // rispondiamo direttamente con l'audio WAV (200/206 Range) sul fallback URL.
          const rangeHeader = req.headers()['range'];
          const total = audioBuffer.byteLength;
          if (rangeHeader && rangeHeader.startsWith('bytes=')) {
            const [sStr, eStr] = rangeHeader.replace('bytes=', '').split('-');
            const start = Number.parseInt(sStr || '0', 10);
            const end = eStr ? Math.min(total - 1, Number.parseInt(eStr, 10)) : total - 1;
            const slice = audioBuffer.subarray(start, end + 1);
            return route.fulfill({
              status: 206,
              headers: {
                'Accept-Ranges': 'bytes',
                'Content-Type': 'audio/wav',
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Content-Length': String(slice.byteLength),
              },
              body: slice,
            });
          }
          return route.fulfill({
            status: 200,
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Type': 'audio/wav',
              'Content-Length': String(total),
            },
            body: audioBuffer,
          });
        }
        if (path === '/api/v1/media/lecture-1h/transcribe') {
          const dryRun = url.searchParams.get('dryRun') === 'true';
          if (dryRun) {
            return route.fulfill({
              status: 200,
              json: {
                documentId: 'lecture-1h',
                dryRun: true,
                transcriptStatus,
                hasOpenAiKey: true,
                consentGranted: false,
                durationMs: 3_600_000,
                durationMinutes: 60,
                estimatedChunks: 4,
                ratePerMinuteUsd: 0.0045,
                estimatedCostUsd: 0.27,
                model: 'gpt-4o-transcribe',
              },
            });
          }
          transcriptStatus = 'pending';
          pollCount = 0;
          return route.fulfill({
            status: 202,
            json: {
              documentId: 'lecture-1h',
              dryRun: false,
              transcriptStatus: 'pending',
              hasOpenAiKey: true,
              consentGranted: true,
              durationMs: 3_600_000,
              durationMinutes: 60,
              estimatedChunks: 4,
              ratePerMinuteUsd: 0.0045,
              estimatedCostUsd: 0.27,
              model: 'gpt-4o-transcribe',
            },
          });
        }
        if (path === '/api/v1/media/lecture-1h/transcript') {
          if (transcriptStatus === 'pending') {
            pollCount += 1;
            if (pollCount >= 1) {
              transcriptStatus = 'ready';
            }
          }
          const fromMs = Number(url.searchParams.get('fromMs') ?? '0');
          const toMs = Number(url.searchParams.get('toMs') ?? '1800000');
          const visible =
            transcriptStatus === 'ready'
              ? ONE_HOUR_SEGMENTS.filter((s) => s.endMs > fromMs && s.startMs < toMs)
              : [];
          const nextSeg =
            transcriptStatus === 'ready'
              ? ONE_HOUR_SEGMENTS.find((s) => s.startMs >= toMs)
              : undefined;
          return route.fulfill({
            status: 200,
            json: {
              documentId: 'lecture-1h',
              transcriptStatus,
              transcriptSource: transcriptStatus === 'ready' ? 'gpt_transcribe' : null,
              durationMs: 3_600_000,
              fromMs,
              toMs,
              nextFromMs: nextSeg ? nextSeg.startMs : null,
              totalSegments: transcriptStatus === 'ready' ? ONE_HOUR_SEGMENTS.length : 0,
              segments: visible,
            },
          });
        }
        if (path === '/api/v1/cards' && method === 'POST') {
          const body = req.postDataJSON() as Record<string, unknown>;
          const created: StoredCard = {
            id: (body.id as string) ?? 'card-media-1',
            documentId: 'lecture-1h',
            documentTitle: 'Lezione 3 · Domanda e offerta (1 ora)',
            highlightId: (body.highlightId as string | null) ?? null,
            type: (body.type as 'qa' | 'cloze') ?? 'cloze',
            front: String(body.front ?? ''),
            back: String(body.back ?? ''),
            originQuote: String(body.originQuote ?? ''),
            locator: (body.locator as Record<string, unknown>) ?? {
              kind: 'media',
              start_ms: 794_000,
            },
            locationLabel: '13:14',
            due: '2026-11-19T08:00:00Z',
            elapsedDays: 0,
            scheduledDays: 0,
            reps: 0,
            lapses: 0,
            state: 'new',
            createdAt: '2026-11-19T10:00:00Z',
            updatedAt: '2026-11-19T10:00:00Z',
          };
          cards.push(created);
          return route.fulfill({ status: 201, json: created });
        }
        if (path === '/api/v1/cards' && method === 'GET') {
          return route.fulfill({ status: 200, json: cards });
        }
        if (path === '/api/v1/review/queue') {
          return route.fulfill({
            status: 200,
            json: {
              dueTotal: cards.length,
              estimatedMinutes: 1,
              documentCount: 1,
              items: cards.map((c) => ({
                card: c,
                intervals: {
                  againSeconds: 60,
                  hardSeconds: 300,
                  goodSeconds: 86400,
                  easySeconds: 345600,
                },
              })),
            },
          });
        }
        if (path.startsWith('/api/v1/review/') && method === 'POST') {
          return route.fulfill({
            status: 200,
            json: {
              card: cards[0],
              reviewLogId: 'rev-1',
              reviewedAt: '2026-11-19T10:05:00Z',
              intervals: {
                againSeconds: 60,
                hardSeconds: 300,
                goodSeconds: 86400,
                easySeconds: 345600,
              },
            },
          });
        }
        if (path === '/api/v1/review/stats') {
          return route.fulfill({
            status: 200,
            json: {
              dueTodayCount: cards.length,
              totalCardsCount: cards.length,
              estimatedMinutes: 1,
              dueDocumentCount: cards.length > 0 ? 1 : 0,
              reviewedLast30Days: 0,
              byDocument: [],
              last30Days: [],
            },
          });
        }
        if (path === '/api/v1/sync') {
          if (method === 'POST') {
            const body = req.postDataJSON() as { operations?: Array<{ opId: string; entity: string; payload?: Record<string, unknown>; entityId?: string }> };
            const ops = body.operations ?? [];
            for (const op of ops) {
              if (op.entity === 'card' && op.payload) {
                const exists = cards.some((c) => c.id === op.entityId);
                if (!exists) {
                  cards.push({
                    id: op.entityId ?? 'card-sync-1',
                    documentId: 'lecture-1h',
                    documentTitle: 'Lezione 3 · Domanda e offerta (1 ora)',
                    highlightId: null,
                    type: (op.payload.type as 'qa' | 'cloze') ?? 'cloze',
                    front: String(op.payload.front ?? ''),
                    back: String(op.payload.back ?? ''),
                    originQuote: String(op.payload.originQuote ?? ''),
                    locator: (op.payload.locator as Record<string, unknown>) ?? {
                      kind: 'media',
                      start_ms: 794_000,
                    },
                    locationLabel: '13:14',
                    due: '2026-11-19T08:00:00Z',
                    elapsedDays: 0,
                    scheduledDays: 0,
                    reps: 0,
                    lapses: 0,
                    state: 'new',
                    createdAt: '2026-11-19T10:00:00Z',
                    updatedAt: '2026-11-19T10:00:00Z',
                  });
                }
              }
            }
            return route.fulfill({
              status: 200,
              json: {
                serverTime: '2026-11-19T10:05:00Z',
                appliedOpIds: ops.map((o) => o.opId),
                highlights: [],
                notes: [],
                positions: [],
                cards,
              },
            });
          }
          return route.fulfill({
            status: 200,
            json: {
              serverTime: '2026-11-19T10:05:00Z',
              hasMore: false,
              highlights: [],
              notes: [],
              positions: [],
              cards,
            },
          });
        }
        return route.fulfill({ status: 200, json: {} });
      });

      // =========================================================================
      // 1. Viewport mobile 390 px: trascrizione di una lezione da 1 ora (F-74, NF-13, NF-24, NF-30, NF-31)
      // =========================================================================
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/read/lecture-1h');

      await expect(page.getByTestId('media-empty-transcript')).toBeVisible();
      await assertWcagAndTouchTargets(page);

      await page.getByTestId('media-auto-transcribe-btn').click();
      await expect(page.getByTestId('media-estimated-cost-usd')).toHaveText('$0.2700 USD');
      await expect(page.getByTestId('media-confirm-transcribe-btn')).toBeDisabled();

      // Conferma consenso esplicito alla prima trascrizione (NF-13)
      await page.getByRole('checkbox').click();
      await expect(page.getByTestId('media-confirm-transcribe-btn')).toBeEnabled();
      await page.getByTestId('media-confirm-transcribe-btn').click();

      // Attende i segmenti sincronizzati e carica anche il secondo blocco dell'ora (NF-24)
      await expect(page.getByTestId('transcript-segment-1')).toContainText('equilibrio di mercato');
      await page.getByTestId('media-load-more-transcript').click();
      await expect(page.getByTestId('transcript-segment-3')).toContainText('lezione di un ora');

      // Verifica accessibilità WCAG 2.1 AA e touch target >= 44px con trascrizione pronta
      await assertWcagAndTouchTargets(page);

      // =========================================================================
      // 2. Seleziona passaggio a 13:14, crea Flashcard in 2 tocchi, ripassa e Apri nel video al secondo esatto (F-78)
      // =========================================================================
      await page.evaluate(() => {
        const p = document.querySelector('[data-testid="transcript-segment-1"] p');
        if (!p || !p.firstChild) {
          throw new Error('Segment paragraph not found');
        }
        const range = document.createRange();
        range.selectNodeContents(p);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });

      await page.getByTestId('selection-flashcard-button').click();
      await page.getByTestId('save-flashcard-button').click();

      await expect.poll(() => cards.length).toBe(1);
      expect(cards[0]?.locator).toMatchObject({ kind: 'media', start_ms: 794_000 });

      // Sessione di ripasso su desktop 1280 px + controllo WCAG AA
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/review');
      await expect(page.getByTestId('review-card-source')).toContainText('13:14');
      await assertWcagAndTouchTargets(page);

      // Gira la carta -> compare "Apri nel video" -> clic riapre la lezione esattamente a 13:14!
      await page.getByTestId('review-active-card').click();
      const openInVideoLink = page.getByTestId('review-open-in-book');
      await expect(openInVideoLink).toHaveText('Apri nel video');
      await openInVideoLink.click();

      await expect(page).toHaveURL(/\/read\/lecture-1h/);
      await expect(page.getByTestId('media-current-time')).toHaveText('13:14');
      await expect(page.getByTestId('transcript-segment-1')).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId('studio-gen-summary')).toBeEnabled();
      await assertWcagAndTouchTargets(page);

      // =========================================================================
      // 3. Su "Slow 3G" (~500 kbps, RTT 350 ms) l'audio parte entro 5 s (F-77, NF-26, NF-27)
      // =========================================================================
      slow3GMode = true;
      savedPositionMs = 0;

      const t0 = Date.now();
      await page.goto('/read/lecture-1h');
      const playBtn = page.getByTestId('media-play-toggle');
      await expect(playBtn).toBeVisible();
      await playBtn.click();

      await page.waitForFunction(() => {
        const audio = document.querySelector('audio');
        return Boolean(audio && (audio.readyState >= 2 || audio.currentTime > 0));
      }, undefined, { timeout: 5000 });

      const elapsedMs = Date.now() - t0;
      expect(elapsedMs).toBeLessThan(5000);
    } finally {
      mediaRangeServer.closeAllConnections();
      await new Promise<void>((resolve) => mediaRangeServer.close(() => resolve()));
    }
  });
});
