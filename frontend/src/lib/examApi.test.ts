import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchExamOverviewApi,
  fetchExamQueueApi,
  fetchExamsApi,
  fetchProjectExamApi,
  formatLocalIsoDate,
  masteryBadgeClasses,
  sanitizeTocItemsForSync,
  syncDocumentToc,
} from './examApi';
import {
  clearTocHashCacheForUser,
  resolveSafeReturnTo,
  TOC_HASH_STORAGE_PREFIX,
} from './offlineSession';

describe('examApi & offlineSession helpers (F-160..F-165, I2, I6, I9, B3)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'XSRF-TOKEN=vitest-exam-csrf; Path=/';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('I2_sanitizeTocItemsForSyncTrimsDropsBlanksCaps300And1000AndRejectsMedia', () => {
    expect(sanitizeTocItemsForSync('media', [{ id: '1', label: 'Intro', pageNumber: 1 }])).toEqual([]);

    const longLabel = 'X'.repeat(350);
    const pdfClean = sanitizeTocItemsForSync('pdf', [
      { id: '0', label: '   ', pageNumber: 1 },
      { id: '1', label: `  ${longLabel}  `, pageNumber: 12.8 },
      { id: '2', label: 'Invalid page', pageNumber: 0 },
    ]);
    expect(pdfClean).toEqual([{ label: 'X'.repeat(300), pageNumber: 12 }]);

    const ebookClean = sanitizeTocItemsForSync('ebook', [
      { id: 'e0', label: 'Cap 0', sectionIndex: 0 },
      { id: 'e1', label: 'Bad', sectionIndex: -1 },
    ]);
    expect(ebookClean).toEqual([{ label: 'Cap 0', sectionIndex: 0 }]);

    const over1000 = Array.from({ length: 1050 }, (_, i) => ({
      id: `p-${i}`,
      label: `Capitolo ${i + 1}`,
      pageNumber: i + 1,
    }));
    expect(sanitizeTocItemsForSync('pdf', over1000)).toHaveLength(1000);
  });

  it('F_163_syncDocumentTocDeduplicatesBySha256ReuploadsOnChangeAndHandlesFallback', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));

    const tocV1 = [{ id: 't1', label: 'Capitolo 1', pageNumber: 1 }];
    const first = await syncDocumentToc('u1', 'd1', 'pdf', tocV1);
    expect(first).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Stesso TOC -> nessuna seconda PUT
    const second = await syncDocumentToc('u1', 'd1', 'pdf', tocV1);
    expect(second).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // TOC cambiato -> nuova PUT
    const tocV2 = [
      { id: 't1', label: 'Capitolo 1', pageNumber: 1 },
      { id: 't2', label: 'Capitolo 2', pageNumber: 20 },
    ];
    const third = await syncDocumentToc('u1', 'd1', 'pdf', tocV2);
    expect(third).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Media o lista vuota -> nessuna PUT
    expect(await syncDocumentToc('u1', 'd2', 'media', tocV1)).toBe(false);
    expect(await syncDocumentToc('u1', 'd2', 'pdf', [])).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('I9_syncDocumentTocAndClearCacheNeverThrowWhenLocalStorageBlocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    await expect(
      syncDocumentToc('u1', 'd1', 'pdf', [{ id: 't1', label: 'Cap 1', pageNumber: 1 }])
    ).resolves.toBe(true);

    vi.restoreAllMocks();
    window.localStorage.setItem(`${TOC_HASH_STORAGE_PREFIX}u1:d1`, 'h1');
    window.localStorage.setItem(`${TOC_HASH_STORAGE_PREFIX}u1:d2`, 'h2');
    window.localStorage.setItem(`${TOC_HASH_STORAGE_PREFIX}u1:d3`, 'h3');
    window.localStorage.setItem(`${TOC_HASH_STORAGE_PREFIX}u2:d1`, 'other-user');

    clearTocHashCacheForUser('u1');
    expect(window.localStorage.getItem(`${TOC_HASH_STORAGE_PREFIX}u1:d1`)).toBeNull();
    expect(window.localStorage.getItem(`${TOC_HASH_STORAGE_PREFIX}u1:d2`)).toBeNull();
    expect(window.localStorage.getItem(`${TOC_HASH_STORAGE_PREFIX}u1:d3`)).toBeNull();
    expect(window.localStorage.getItem(`${TOC_HASH_STORAGE_PREFIX}u2:d1`)).toBe('other-user');
  });

  it('I6_captivePortal200HtmlNonJsonThrowsExplicitError', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response('<html><body>Captive Portal</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
    );

    await expect(fetchExamsApi()).rejects.toThrow('invalid-exam-payload');
    await expect(fetchProjectExamApi('p1')).rejects.toThrow('invalid-exam-payload');
    await expect(fetchExamOverviewApi('p1')).rejects.toThrow('invalid-exam-payload');
    await expect(fetchExamQueueApi('p1')).rejects.toThrow('invalid-exam-payload');
  });

  it('B3_resolveSafeReturnToPreservesInternalPathsAndBlocksOpenRedirects', () => {
    expect(resolveSafeReturnTo({ from: '/projects/p1/exam' })).toBe('/projects/p1/exam');
    expect(resolveSafeReturnTo({ from: '/review?project=p1&exam=1' })).toBe(
      '/review?project=p1&exam=1'
    );
    expect(resolveSafeReturnTo({ from: '//evil.com/phish' })).toBe('/library');
    expect(resolveSafeReturnTo({ from: 'https://evil.com' })).toBe('/library');
    expect(resolveSafeReturnTo({ from: '/login' })).toBe('/library');
    expect(resolveSafeReturnTo({ from: '/register' })).toBe('/library');
    expect(resolveSafeReturnTo(null)).toBe('/library');
    expect(resolveSafeReturnTo(null, '/')).toBe('/');
  });

  it('formatLocalIsoDateUsesLocalCalendarComponentsAndBadgeClassesUseAccessibleTokens', () => {
    const localMidnight = new Date(2026, 11, 5, 0, 15, 0);
    expect(formatLocalIsoDate(localMidnight)).toBe('2026-12-05');
    expect(masteryBadgeClasses('SOLID')).toContain('bg-success');
    expect(masteryBadgeClasses('SOLID')).toContain('text-on-ink');
    expect(masteryBadgeClasses('FADING')).toContain('bg-amber-tint');
    expect(masteryBadgeClasses('WEAK')).toContain('text-danger');
    expect(masteryBadgeClasses('UNSTUDIED')).toContain('text-text-muted');
  });
});
