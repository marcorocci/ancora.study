import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

async function assertTouchTargetsAndAxe(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const undersized = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('a, button, input, select, textarea')
    );
    const bad: string[] = [];
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.classList.contains('sr-only') ||
        Boolean(el.closest('[aria-hidden="true"]'))
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        continue;
      }
      const minSize = el.dataset.inlineTarget === 'true' ? 24 : 43.5;
      if (rect.height < minSize || rect.width < minSize) {
        bad.push(
          `${el.tagName}#${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`
        );
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);
}

interface MockSource {
  documentId: string;
  title: string;
  author: string;
  originalFormat: string;
  renderKind: string;
  status: string;
  hasCover: boolean;
  pageCount: null;
  position: number;
  aiEnabled: boolean;
  addedAt: string;
  mediaSource: string;
  youtubeVideoId: string;
  transcriptStatus: 'none' | 'ready';
  transcriptSource: string | null;
  groupedInProject: boolean;
}

interface MockProject {
  id: string;
  title: string;
  description: string | null;
  color: string;
  lastActiveDocumentId: string | null;
  sourceCount: number;
  groupedSourceCount: number;
  youtubePlaylistId: string | null;
  sources: MockSource[];
  createdAt: string;
  updatedAt: string;
}

test.describe('Fase 18 — Importazione Playlist YouTube & Sottotitoli Multipli (F-180..F-184)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`F_180_to_F_184_NF_30_NF_31_NF_33_playlistImportGroupingBatchSubtitlesAndOptInDelete_${theme}`, async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));

      // Evita richieste reali a youtube.com / youtube-nocookie.com nell'ambiente offline/sandbox E2E senza errori console
      await page.route('**/*youtube.com/**', (route) =>
        route.fulfill({
          status: 200,
          contentType: route.request().url().includes('iframe_api')
            ? 'application/javascript'
            : 'text/html',
          body: route.request().url().includes('iframe_api') ? '// stub' : '<!doctype html><html></html>',
        })
      );
      await page.route('**/*youtube-nocookie.com/**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html></html>',
        })
      );
      await page.route('**/*ytimg.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) })
      );

      const projects: MockProject[] = [];
      const documents: Array<Record<string, unknown>> = [];
      const transcriptSegmentsByDoc: Record<string, Array<Record<string, unknown>>> = {};
      let lastDeleteUrl = '';

      const previewItems = Array.from({ length: 18 }, (_, idx) => ({
        position: idx + 1,
        videoId: `vidE2e${String(idx + 1).padStart(5, '0')}`,
        title: `Lezione ${idx + 1} - Analisi Matematica`,
        channelTitle: 'Canale Ateneo',
        durationMs: 1_200_000,
        alreadyInLibrary: false,
        existingDocumentId: null,
      }));

      await page.addInitScript((tMode) => {
        window.localStorage.setItem('ancora.locale', 'it');
        window.localStorage.setItem('ancora.theme', tMode);
      }, theme);

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-f18; Path=/' },
            body: JSON.stringify({ token: 'e2e-f18' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-4000-8000-000000000118',
              email: 'marco@ancora.study',
              displayName: 'Marco',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 0,
              storageQuotaBytes: 2147483648,
              videoUsedBytes: 0,
              videoQuotaBytes: 5368709120,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-12-04T08:00:00Z',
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
                theme,
                fontFamily: 'Literata',
                fontSize: 18,
                lineHeight: 1.65,
                margin: 'medium',
                layout: 'paginated',
                pdfLayout: 'paginated',
              },
              defaultProvider: 'openrouter',
              defaultModel: 'openai/gpt-4o-mini',
              translateTo: 'it',
              dailyReminderEnabled: false,
              dailyReminderTime: '20:00',
              dailyReminderTimezone: 'Europe/Rome',
            }),
          });
          return;
        }
        if (path === '/api/v1/tags') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/exams') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/ai/keys') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ keys: [], defaultProvider: 'openrouter', defaultModel: 'openai/gpt-4o-mini' }),
          });
          return;
        }
        if (path === '/api/v1/media/youtube/playlist/preview' && method === 'POST') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              playlistId: 'PLanalisiE2E018',
              title: 'Corso Analisi 1',
              description: 'Videolezioni complete di Analisi 1',
              channelTitle: 'Canale Ateneo',
              privacyStatus: 'unlisted',
              totalReportedItems: 18,
              availableCount: 18,
              alreadyInLibraryCount: 0,
              skippedUnavailableCount: 0,
              truncated: false,
              maxImportItems: 100,
              confirmThreshold: 15,
              totalDurationMs: 18 * 1_200_000,
              items: previewItems,
            }),
          });
          return;
        }
        if (path === '/api/v1/media/youtube/playlist/import' && method === 'POST') {
          const payload = JSON.parse(req.postData() ?? '{}') as {
            selectedVideoIds?: string[];
            projectTitle?: string;
            projectColor?: string;
          };
          const chosen = previewItems.filter((item) =>
            (payload.selectedVideoIds ?? []).includes(item.videoId)
          );
          const nowIso = '2026-12-04T10:00:00Z';
          const createdDocs = chosen.map((item, idx) => {
            const docId = `doc-yt-${idx + 1}`;
            const doc = {
              id: docId,
              title: item.title,
              author: item.channelTitle,
              language: 'it',
              originalFormat: 'youtube',
              renderKind: 'media',
              category: 'media',
              hasCover: false,
              sizeBytes: 0,
              pageCount: null,
              progress: 0,
              status: 'ready',
              error: null,
              mediaSource: 'youtube',
              youtubeVideoId: item.videoId,
              sourceUrl: `https://www.youtube.com/watch?v=${item.videoId}`,
              durationMs: item.durationMs,
              transcriptStatus: 'none',
              transcriptSource: null,
              tags: [],
              lastOpenedAt: null,
              createdAt: nowIso,
              groupedInProject: true,
            };
            documents.push(doc);
            return doc;
          });
          const proj: MockProject = {
            id: 'proj-analisi-e2e',
            title: payload.projectTitle || 'Corso Analisi 1',
            description: null,
            color: payload.projectColor || 'ink',
            lastActiveDocumentId: createdDocs[0]?.id ?? null,
            sourceCount: createdDocs.length,
            groupedSourceCount: createdDocs.length,
            youtubePlaylistId: 'PLanalisiE2E018',
            sources: createdDocs.map((d, idx) => ({
              documentId: d.id,
              title: d.title,
              author: d.author,
              originalFormat: 'youtube',
              renderKind: 'media',
              status: 'ready',
              hasCover: false,
              pageCount: null,
              position: idx,
              aiEnabled: true,
              addedAt: nowIso,
              mediaSource: 'youtube',
              youtubeVideoId: d.youtubeVideoId,
              transcriptStatus: 'none',
              transcriptSource: null,
              groupedInProject: true,
            })),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          projects.splice(0, projects.length, proj);

          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              playlistId: 'PLanalisiE2E018',
              project: proj,
              documents: createdDocs,
              createdCount: createdDocs.length,
              reusedCount: 0,
              skippedUnavailableCount: 0,
              appliedTag: null,
            }),
          });
          return;
        }
        if (path === '/api/v1/projects' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(projects),
          });
          return;
        }
        if (path.startsWith('/api/v1/projects/')) {
          const rest = path.slice('/api/v1/projects/'.length);
          if (method === 'DELETE' && !rest.includes('/')) {
            lastDeleteUrl = req.url();
            const cleanup = url.searchParams.get('deleteGroupedVideosWithoutStudyData') === 'true';
            projects.splice(0, projects.length);
            if (cleanup) {
              documents.splice(0, documents.length);
            }
            await route.fulfill({ status: 204, body: '' });
            return;
          }
          if (rest.endsWith('/notebook')) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                projectId: projects[0]?.id ?? 'proj-analisi-e2e',
                highlights: [],
                cards: [],
                notes: [],
              }),
            });
            return;
          }
          if (rest.endsWith('/studio/artifacts')) {
            await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
            return;
          }
          if (method === 'GET' && !rest.includes('/')) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(projects[0] ?? null),
            });
            return;
          }
          if (method === 'PATCH') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(projects[0] ?? null),
            });
            return;
          }
        }
        if (path === '/api/v1/documents' && method === 'GET') {
          const includeGrouped = url.searchParams.get('includeGrouped') === 'true';
          const visible = includeGrouped
            ? documents
            : documents.filter((d) => !d.groupedInProject);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              items: visible,
              nextCursor: null,
              totalCount: visible.length,
            }),
          });
          return;
        }
        if (path.startsWith('/api/v1/documents/')) {
          const parts = path.split('/').filter(Boolean); // ['api','v1','documents',docId,...]
          const docId = parts[3] ?? '';
          const sub = parts[4] ?? '';
          if (sub === 'transcript' && method === 'PUT') {
            const targetDoc = documents.find((d) => d.id === docId);
            if (targetDoc) {
              targetDoc.transcriptStatus = 'ready';
              targetDoc.transcriptSource = 'manual_srt';
            }
            for (const p of projects) {
              for (const s of p.sources) {
                if (s.documentId === docId) {
                  s.transcriptStatus = 'ready';
                  s.transcriptSource = 'manual_srt';
                }
              }
            }
            transcriptSegmentsByDoc[docId] = [
              {
                id: `seg-${docId}-1`,
                ordinal: 0,
                startMs: 0,
                endMs: 5000,
                text: `Trascrizione caricata per ${docId}`,
              },
            ];
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                documentId: docId,
                transcriptStatus: 'ready',
                segmentCount: 1,
              }),
            });
            return;
          }
          if (sub === 'transcript' && method === 'GET') {
            const segs = transcriptSegmentsByDoc[docId] ?? [];
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                documentId: docId,
                transcriptStatus: segs.length > 0 ? 'ready' : 'none',
                transcriptSource: segs.length > 0 ? 'manual_srt' : null,
                segments: segs,
                chapters: [],
              }),
            });
            return;
          }
          if (sub === 'position') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ progress: 0, locator: null }),
            });
            return;
          }
          if (sub === 'highlights' || sub === 'notes' || sub === 'cards') {
            await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
            return;
          }
          if (!sub && method === 'GET') {
            const doc = documents.find((d) => d.id === docId) ?? documents[0];
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(doc ?? {}),
            });
            return;
          }
        }
        if (path.startsWith('/api/v1/media/') && path.endsWith('/chapters')) {
          const docId = path.split('/')[4] ?? '';
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ documentId: docId, chapters: [] }),
          });
          return;
        }
        if (path.startsWith('/api/v1/media/') && path.endsWith('/transcript')) {
          const docId = path.split('/')[4] ?? '';
          if (method === 'POST') {
            const targetDoc = documents.find((d) => d.id === docId);
            if (targetDoc) {
              targetDoc.transcriptStatus = 'ready';
              targetDoc.transcriptSource = 'manual_srt';
            }
            for (const p of projects) {
              for (const s of p.sources) {
                if (s.documentId === docId) {
                  s.transcriptStatus = 'ready';
                  s.transcriptSource = 'manual_srt';
                }
              }
            }
            transcriptSegmentsByDoc[docId] = [
              {
                id: `seg-${docId}-1`,
                idx: 0,
                startMs: 0,
                endMs: 5000,
                text: `Trascrizione caricata per ${docId}`,
              },
            ];
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                documentId: docId,
                transcriptStatus: 'ready',
                transcriptSource: 'manual_srt',
                durationMs: 1_200_000,
                fromMs: 0,
                toMs: 1_800_000,
                nextFromMs: null,
                totalSegments: 1,
                segments: transcriptSegmentsByDoc[docId],
              }),
            });
            return;
          }
          const segs = transcriptSegmentsByDoc[docId] ?? [];
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: docId,
              transcriptStatus: segs.length > 0 ? 'ready' : 'none',
              transcriptSource: segs.length > 0 ? 'manual_srt' : null,
              durationMs: 1_200_000,
              fromMs: 0,
              toMs: 1_800_000,
              nextFromMs: null,
              totalSegments: segs.length,
              segments: segs,
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 1. Apri Libreria, clicca "+ Aggiungi" e incolla link playlist da 18 episodi
      await page.goto('/library');
      await page.getByRole('button', { name: /Aggiungi/i }).first().click();
      await page
        .getByTestId('library-link-input')
        .fill('https://www.youtube.com/playlist?list=PLanalisiE2E018');
      await page.getByTestId('library-link-submit').click();

      // 2. Anteprima playlist caricata con 18 video -> pulsante importa disabilitato finché non si conferma
      await expect(page.getByTestId('youtube-playlist-modal')).toBeVisible();
      const importBtn = page.getByTestId('playlist-import-submit');
      await expect(importBtn).toBeDisabled();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('playlist-confirm-large-checkbox').click();
      await expect(importBtn).toBeEnabled();
      await importBtn.click();

      // 3. Atterra sul workspace del Progetto creato (/projects/proj-analisi-e2e)
      await expect(page).toHaveURL(/\/projects\/proj-analisi-e2e/);

      // Verifica anti-duplicazione: MediaReaderView integrato senza secondo header, né AI/Quaderno/indietro duplicati
      await expect(page.getByTestId('media-reader-root')).toBeVisible();
      await expect(page.getByTestId('reader-ai-button')).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Sottolineature e note' })).toHaveCount(1);
      await expect(page.getByRole('link', { name: 'Torna alla libreria' })).toHaveCount(1);
      await expect(page.getByTestId('project-header-subtitle')).toContainText('00:00 / 20:00');
      await expect(page.getByTestId('project-header-subtitle')).not.toContainText('del libro');
      await assertTouchTargetsAndAxe(page);

      // Su mobile (< 1024px) apre il foglio Fonti/Indice prima di accedere ai pulsanti sorgenti
      const isMobile = (page.viewportSize()?.width ?? 1280) < 1024;
      if (isMobile) {
        const sourcesToggle = page.getByRole('button', { name: /Fonti|Indice/i }).first();
        await sourcesToggle.click();
      }
      await expect(page.getByTestId('project-batch-subtitles-btn')).toBeVisible();
      await expect(page.getByTestId('project-source-transcript-badge-doc-yt-1')).toContainText(
        /Senza trascrizione/i
      );

      // 4. Apre "Abbina .srt / .vtt", carica 2 file .srt e verifica l'abbinamento automatico + aggiornamento badge
      await page.getByTestId('project-batch-subtitles-btn').click();
      await expect(page.getByTestId('project-batch-subtitles-modal')).toBeVisible();
      await page.getByTestId('batch-subtitles-file-input').setInputFiles([
        {
          name: 'Analisi - Lezione 01 [vidE2e00001].it.srt',
          mimeType: 'text/plain',
          buffer: Buffer.from('1\n00:00:00,000 --> 00:00:04,000\nLimiti fondamentali.\n', 'utf-8'),
        },
        {
          name: 'Analisi - Lezione 02.srt',
          mimeType: 'text/plain',
          buffer: Buffer.from('1\n00:00:00,000 --> 00:00:04,000\nDerivate e continuità.\n', 'utf-8'),
        },
      ]);

      await expect(page.getByTestId('batch-subtitles-submit')).toBeEnabled();
      expect(
        await page
          .getByTestId('batch-subtitles-submit')
          .evaluate((el) => window.getComputedStyle(el).opacity)
      ).toBe('1');
      await assertTouchTargetsAndAxe(page);
      await page.getByTestId('batch-subtitles-submit').click();
      await expect(page.getByText(/Sottotitoli salvati per 2 lezioni/i)).toBeVisible();
      await page.keyboard.press('Escape');

      if (isMobile) {
        const sourcesToggle = page.getByRole('button', { name: /Fonti|Indice/i }).first();
        await sourcesToggle.click();
      }
      await expect(page.getByTestId('project-source-transcript-badge-doc-yt-1')).toContainText(
        /Trascrizione pronta/i
      );
      await expect(page.getByTestId('project-source-transcript-badge-doc-yt-2')).toContainText(
        /Trascrizione pronta/i
      );

      // 5. Torna in Libreria: vista pulita (home-projects-section visibile, episodi nascosti di default)
      await page.goto('/library');
      await expect(page.getByTestId('home-projects-section')).toBeVisible();
      await expect(page.getByTestId('library-only-grouped-state')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      // Foglio rapido episodi
      await page.getByTestId('project-episodes-btn-proj-analisi-e2e').click();
      await expect(page.getByTestId('project-quick-episodes-sheet')).toBeVisible();
      await expect(page.getByTestId('quick-episode-link-doc-yt-1')).toBeVisible();
      await page.keyboard.press('Escape');

      // Toggle "Episodi dei progetti" rivela gli episodi nella Libreria
      await page.getByTestId('library-toggle-grouped').click();
      await expect(page.getByText('Lezione 1 - Analisi Matematica').first()).toBeVisible();

      // 6. Apri vista Progetti ed elimina il progetto con la spunta opzionale di pulizia
      await page.getByTestId('library-filter-projects').click();
      await page.getByTestId('project-delete-proj-analisi-e2e').click();
      await expect(page.getByTestId('delete-project-confirm-dialog')).toBeVisible();
      const cleanupCheck = page.getByTestId('delete-project-cleanup-videos-checkbox');
      await expect(cleanupCheck).toHaveAttribute('aria-checked', 'false');
      await assertTouchTargetsAndAxe(page);
      await cleanupCheck.click();
      await expect(cleanupCheck).toHaveAttribute('aria-checked', 'true');
      await page.getByTestId('delete-project-confirm-submit').click();

      await expect(page.getByTestId('delete-project-confirm-dialog')).toBeHidden();
      expect(lastDeleteUrl).toContain('deleteGroupedVideosWithoutStudyData=true');
      expect(consoleErrors).toEqual([]);
    });

    test(`ADR0011_F_70_F_71_NF_30_NF_31_youtubeRetryCaptionsBatchSyncNoCookieSheetAndProfileCallback_${theme}`, async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));

      await page.route('**/*youtube.com/**', (route) =>
        route.fulfill({
          status: 200,
          contentType: route.request().url().includes('iframe_api')
            ? 'application/javascript'
            : 'text/html',
          body: route.request().url().includes('iframe_api') ? '// stub' : '<!doctype html><html></html>',
        })
      );
      await page.route('**/*youtube-nocookie.com/**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html></html>',
        })
      );
      await page.route('**/*ytimg.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) })
      );

      await page.addInitScript((tMode) => {
        window.localStorage.setItem('ancora.locale', 'it');
        window.localStorage.setItem('ancora.theme', tMode);
      }, theme);

      const nowIso = '2026-12-08T10:00:00Z';
      const ownDocs: Array<Record<string, unknown>> = [
        {
          id: 'doc-own-1',
          title: 'Lezione 1 - Canale Marco',
          author: 'Canale Marco',
          language: 'it',
          originalFormat: 'youtube',
          renderKind: 'media',
          category: 'media',
          hasCover: false,
          sizeBytes: 0,
          pageCount: null,
          progress: 0,
          status: 'ready',
          error: null,
          mediaSource: 'youtube',
          youtubeVideoId: 'vidOwnE2e01',
          sourceUrl: 'https://www.youtube.com/watch?v=vidOwnE2e01',
          durationMs: 600_000,
          transcriptStatus: 'none',
          transcriptSource: null,
          tags: [],
          lastOpenedAt: null,
          createdAt: nowIso,
          groupedInProject: true,
        },
        {
          id: 'doc-own-2',
          title: 'Lezione 2 - Canale Marco',
          author: 'Canale Marco',
          language: 'it',
          originalFormat: 'youtube',
          renderKind: 'media',
          category: 'media',
          hasCover: false,
          sizeBytes: 0,
          pageCount: null,
          progress: 0,
          status: 'ready',
          error: null,
          mediaSource: 'youtube',
          youtubeVideoId: 'vidOwnE2e02',
          sourceUrl: 'https://www.youtube.com/watch?v=vidOwnE2e02',
          durationMs: 720_000,
          transcriptStatus: 'none',
          transcriptSource: null,
          tags: [],
          lastOpenedAt: null,
          createdAt: nowIso,
          groupedInProject: true,
        },
      ];
      const ownProject: MockProject = {
        id: 'proj-own-e2e',
        title: 'Playlist Personale Marco',
        description: null,
        color: 'ink',
        lastActiveDocumentId: 'doc-own-1',
        sourceCount: 2,
        groupedSourceCount: 2,
        youtubePlaylistId: 'PLownMarcoE2E',
        sources: ownDocs.map((d, idx) => ({
          documentId: String(d.id),
          title: String(d.title),
          author: String(d.author),
          originalFormat: 'youtube',
          renderKind: 'media',
          status: 'ready',
          hasCover: false,
          pageCount: null,
          position: idx,
          aiEnabled: true,
          addedAt: nowIso,
          mediaSource: 'youtube',
          youtubeVideoId: String(d.youtubeVideoId),
          transcriptStatus: 'none',
          transcriptSource: null,
          groupedInProject: true,
        })),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const segmentsByDoc: Record<string, Array<Record<string, unknown>>> = {};

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-adr11; Path=/' },
            body: JSON.stringify({ token: 'e2e-adr11' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-4000-8000-000000000119',
              email: 'marco@ancora.study',
              displayName: 'Marco',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 0,
              storageQuotaBytes: 2147483648,
              videoUsedBytes: 0,
              videoQuotaBytes: 5368709120,
              onboardingCompleted: true,
              googleLinked: true,
              youtubeLinked: true,
              youtubeChannelTitle: 'Canale Marco',
              createdAt: nowIso,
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
              reminderPush: false,
              reminderEmail: false,
              readerPrefs: { theme, layout: 'paginated', pdfLayout: 'paginated' },
              defaultProvider: null,
              defaultModel: null,
              aiResponseLanguage: 'ui',
              translateTo: 'it',
            }),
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
        if (path === '/api/v1/ai/usage') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              totalRequests: 0,
              totalInputTokens: 0,
              totalOutputTokens: 0,
              byModel: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/tags' || path === '/api/v1/exams') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/projects/proj-own-e2e' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(ownProject),
          });
          return;
        }
        if (path === '/api/v1/projects/proj-own-e2e/notebook') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              projectId: 'proj-own-e2e',
              highlights: [],
              cards: [],
              notes: [],
            }),
          });
          return;
        }
        if (path === '/api/v1/projects/proj-own-e2e/studio/artifacts') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path.startsWith('/api/v1/documents/')) {
          const parts = path.split('/').filter(Boolean);
          const docId = parts[3] ?? '';
          const sub = parts[4] ?? '';
          if (!sub && method === 'GET') {
            const doc = ownDocs.find((d) => d.id === docId) ?? ownDocs[0];
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(doc),
            });
            return;
          }
          if (sub === 'position') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ progress: 0, locator: null }),
            });
            return;
          }
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path.startsWith('/api/v1/media/') && path.endsWith('/chapters')) {
          const docId = path.split('/')[4] ?? '';
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ documentId: docId, chapters: [] }),
          });
          return;
        }
        if (path.startsWith('/api/v1/media/') && path.endsWith('/transcript/youtube') && method === 'POST') {
          const docId = path.split('/')[4] ?? '';
          const doc = ownDocs.find((d) => d.id === docId);
          if (doc) {
            doc.transcriptStatus = 'ready';
            doc.transcriptSource = 'youtube_oauth';
          }
          for (const src of ownProject.sources) {
            if (src.documentId === docId) {
              src.transcriptStatus = 'ready';
              src.transcriptSource = 'youtube_oauth';
            }
          }
          segmentsByDoc[docId] = [
            {
              id: `seg-${docId}-yt`,
              idx: 0,
              startMs: 1_000,
              endMs: 9_000,
              text: `Sottotitoli ufficiali YouTube sincronizzati per ${docId}.`,
            },
          ];
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: docId,
              transcriptStatus: 'ready',
              transcriptSource: 'youtube_oauth',
              durationMs: 600_000,
              fromMs: 0,
              toMs: 1_800_000,
              nextFromMs: null,
              totalSegments: 1,
              segments: segmentsByDoc[docId],
            }),
          });
          return;
        }
        if (path.startsWith('/api/v1/media/') && path.endsWith('/transcript') && method === 'GET') {
          const docId = path.split('/')[4] ?? '';
          const segs = segmentsByDoc[docId] ?? [];
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: docId,
              transcriptStatus: segs.length > 0 ? 'ready' : 'none',
              transcriptSource: segs.length > 0 ? 'youtube_oauth' : null,
              durationMs: 600_000,
              fromMs: 0,
              toMs: 1_800_000,
              nextFromMs: null,
              totalSegments: segs.length,
              segments: segs,
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 1. Apri il progetto sul primo video senza sottotitoli -> scarica dal proprio canale
      await page.goto('/projects/proj-own-e2e');
      await expect(page.getByTestId('media-sync-youtube-captions-btn')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('media-sync-youtube-captions-btn').click();
      await expect(page.getByTestId('transcript-segment-0')).toContainText(
        'Sottotitoli ufficiali YouTube sincronizzati per doc-own-1.'
      );

      // 2. Link esterno YouTube e foglio "Problemi col video?" con modalità youtube-nocookie
      await expect(page.getByTestId('media-open-youtube-btn')).toHaveAttribute(
        'href',
        'https://www.youtube.com/watch?v=vidOwnE2e01'
      );
      await page.getByTestId('media-youtube-troubleshoot-btn').click();
      await expect(page.getByTestId('media-youtube-help-sheet')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('media-youtube-nocookie-btn').click();
      await expect(page.getByTestId('youtube-player-container')).toHaveAttribute(
        'data-youtube-host',
        'youtube-nocookie'
      );

      // 3. Batch sync sottotitoli YouTube dal modale del progetto per la lezione 2 rimasta senza trascrizione
      const isMobile = (page.viewportSize()?.width ?? 1280) < 1024;
      if (isMobile) {
        await page.getByRole('button', { name: /Fonti|Indice/i }).first().click();
      }
      await page.getByTestId('project-batch-subtitles-btn').click();
      await expect(page.getByTestId('batch-youtube-sync-section')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('batch-youtube-sync-btn').click();
      await expect(page.getByTestId('batch-youtube-sync-summary')).toContainText(
        /Sottotitoli scaricati da YouTube per 1 video/i
      );
      await page.keyboard.press('Escape');

      if (isMobile) {
        await page.getByRole('button', { name: /Fonti|Indice/i }).first().click();
      }
      await expect(page.getByTestId('project-source-transcript-badge-doc-own-2')).toContainText(
        /Trascrizione pronta/i
      );

      // 4. Verifica callback OAuth YouTube su /profile?youtube=connected (notice + pulizia query param)
      await page.goto('/profile?youtube=connected');
      await expect(page.getByTestId('profile-youtube-notice')).toBeVisible();
      await expect(page).toHaveURL(/\/profile$/);
      await assertTouchTargetsAndAxe(page);

      expect(consoleErrors).toEqual([]);
    });
  }
});
