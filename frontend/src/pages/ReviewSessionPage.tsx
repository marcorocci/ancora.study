import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, GraduationCap, Lock, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { GuestBanner } from '../components/auth/GuestBanner';
import { Button } from '../components/ui/Button';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import {
  EXAM_OVERVIEW_QUERY_PREFIX,
  EXAMS_QUERY_KEY,
  fetchExamQueueApi,
} from '../lib/examApi';
import { isOfflineNow } from '../lib/offlineSession';
import {
  buildOfflineReviewQueue,
  cacheCardsLocally,
  submitReviewOfflineFirst,
} from '../lib/offlineSync';
import {
  buildCardReaderHref,
  fetchReviewQueueApi,
  formatFsrsInterval,
  parseClozeSegments,
  type ReviewQueueItem,
  STUDY_STATS_QUERY_KEY,
} from '../lib/studyApi';

interface SessionQueueItem extends ReviewQueueItem {
  examExtra?: boolean;
  projectedRetrievability?: number | null;
}

/**
 * Sessione di ripasso a schermo intero senza barra di navigazione inferiore
 * (Ripasso.dc.html, F-50, F-52, F-53, F-54, F-164, NF-25, NF-30).
 */
export function ReviewSessionPage() {
  const [searchParams] = useSearchParams();
  const { t, locale } = useI18n();
  const { user, isOfflineSession } = useAuth();
  const queryClient = useQueryClient();

  const documentFilter = searchParams.get('document') ?? undefined;
  const tagFilter = searchParams.get('tag') ?? undefined;
  const projectFilter = searchParams.get('project') ?? undefined;
  const examMode = searchParams.get('exam') === '1' && Boolean(projectFilter);
  const backHref =
    examMode && projectFilter
      ? `/projects/${encodeURIComponent(projectFilter)}/exam`
      : '/study';

  const [queue, setQueue] = useState<SessionQueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [examBlockedReason, setExamBlockedReason] = useState<
    'pro-required' | 'exam-not-found' | null
  >(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineDocIds, setOfflineDocIds] = useState<Set<string>>(new Set());
  const cardShownAtRef = useRef<number>(Date.now());

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(false);
    setExamBlockedReason(null);

    const loadOfflineFallback = async () => {
      if (!user?.id) {
        setError(true);
        return;
      }
      const [localQueue, offlineStore] = await Promise.all([
        buildOfflineReviewQueue(user.id, documentFilter, 100),
        import('../lib/offlineContentStore').then((m) => m.listOfflineDocuments(user.id)).catch(() => []),
      ]);
      setOfflineDocIds(
        new Set(offlineStore.filter((d) => d.status === 'ready').map((d) => d.documentId))
      );
      setOfflineMode(true);
      setQueue(localQueue.items);
      setCurrentIndex(0);
      setRevealed(false);
      cardShownAtRef.current = Date.now();
    };

    if (isOfflineNow() || isOfflineSession) {
      try {
        await loadOfflineFallback();
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const items: SessionQueueItem[] = examMode && projectFilter
        ? (await fetchExamQueueApi(projectFilter, 100)).items
        : (
            await fetchReviewQueueApi({
              documentId: documentFilter,
              tagId: tagFilter,
              projectId: projectFilter,
              limit: 100,
            })
          ).items;
      if (user?.id && items.length > 0) {
        void cacheCardsLocally(
          user.id,
          items.map((item) => item.card)
        );
      }
      setOfflineMode(false);
      setQueue(items);
      setCurrentIndex(0);
      setRevealed(false);
      cardShownAtRef.current = Date.now();
    } catch (err) {
      if (examMode && err instanceof ApiError) {
        if (err.status === 402) {
          setExamBlockedReason('pro-required');
          return;
        }
        if (err.status === 404) {
          setExamBlockedReason('exam-not-found');
          return;
        }
      }
      try {
        await loadOfflineFallback();
      } catch {
        setError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [documentFilter, examMode, isOfflineSession, projectFilter, tagFilter, user?.id]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const activeItem = queue[currentIndex];

  const handleRate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!activeItem || !user?.id || submitting) {
        return;
      }
      setSubmitting(true);
      const durationMs = Math.max(0, Date.now() - cardShownAtRef.current);
      const fallbackSeconds =
        rating === 1
          ? activeItem.intervals.againSeconds
          : rating === 2
            ? activeItem.intervals.hardSeconds
            : rating === 3
              ? activeItem.intervals.goodSeconds
              : activeItem.intervals.easySeconds;

      try {
        await submitReviewOfflineFirst({
          userId: user.id,
          card: activeItem.card,
          rating,
          durationMs,
          fallbackIntervalSeconds: fallbackSeconds,
        });
        void queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY });
        if (projectFilter) {
          void queryClient.invalidateQueries({ queryKey: EXAM_OVERVIEW_QUERY_PREFIX });
          void queryClient.invalidateQueries({ queryKey: EXAMS_QUERY_KEY });
        }
        setRevealed(false);
        setCurrentIndex((idx) => idx + 1);
        cardShownAtRef.current = Date.now();
      } finally {
        setSubmitting(false);
      }
    },
    [activeItem, projectFilter, queryClient, submitting, user?.id]
  );

  // Scorciatoie da tastiera su desktop: Spazio per girare, 1-4 per valutare
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeItem || submitting) {
        return;
      }
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
        e.preventDefault();
        void handleRate(Number(e.key) as 1 | 2 | 3 | 4);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeItem, handleRate, revealed, submitting]);

  if (loading) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <LoadingState />
      </main>
    );
  }

  if (examBlockedReason) {
    const isProBlocked = examBlockedReason === 'pro-required';
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <section
          data-testid={`review-exam-blocked-${examBlockedReason}`}
          className="w-full max-w-[460px] p-6 bg-surface border border-border rounded-xl shadow-card flex flex-col items-center text-center gap-4"
        >
          {isProBlocked ? (
            <Lock size={40} strokeWidth={1.8} className="text-amber-text" aria-hidden="true" />
          ) : (
            <GraduationCap size={40} strokeWidth={1.8} className="text-ink" aria-hidden="true" />
          )}
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {isProBlocked ? t('review.examProBlockedTitle') : t('review.examNotFoundTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted leading-relaxed">
            {isProBlocked
              ? t('review.examProBlockedDescription')
              : t('review.examNotFoundDescription')}
          </p>
          <Button variant="primary" asChild className="w-full">
            <Link to={backHref} className="no-underline">
              {t('review.examBackToExam')}
            </Link>
          </Button>
        </section>
      </main>
    );
  }

  if (error) {
    return (
      <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
        <ErrorState onRetry={() => void loadQueue()} />
      </main>
    );
  }

  const totalCount = queue.length;
  const isFinished = totalCount === 0 || currentIndex >= totalCount;

  if (isFinished) {
    return (
      <div className="min-h-screen bg-paper text-text flex flex-col">
        <GuestBanner />
        <div className="flex-grow flex flex-col items-center justify-center p-6">
          <section
            data-testid="review-session-completed"
            className="w-full max-w-[460px] p-6 bg-surface border border-border rounded-xl shadow-card flex flex-col items-center text-center gap-4"
          >
            <CheckCircle2 size={44} strokeWidth={1.8} className="text-success" aria-hidden="true" />
            <h1 className="m-0 font-reading text-3xl font-semibold text-text">
              {totalCount === 0 ? t('study.emptyHeroTitle') : t('review.completedTitle')}
            </h1>
            <p className="m-0 text-base text-text-muted leading-relaxed">
              {totalCount === 0
                ? t('review.noDueCardsDescription')
                : t('review.completedDescription', { count: String(totalCount) })}
            </p>
            <Button variant="primary" asChild className="w-full">
              <Link to={backHref} data-testid="review-completed-back-link" className="no-underline">
                {examMode ? t('review.examBackToExam') : t('review.backToStudy')}
              </Link>
            </Button>
          </section>
        </div>
      </div>
    );
  }

  const { card, intervals } = activeItem!;
  const progressPct = Math.round(((currentIndex + 1) / totalCount) * 100);
  const sourceLabel = [card.documentTitle, card.locationLabel].filter(Boolean).join(' · ');
  const isCloze = card.type === 'cloze';
  const clozeSegments = isCloze ? parseClozeSegments(card.front) : [];

  return (
    <div className="min-h-screen bg-paper text-text flex flex-col w-full">
      <GuestBanner />
      <div className="flex-grow flex flex-col max-w-[680px] mx-auto w-full">
      {/* Barra superiore della sessione (Ripasso.dc.html righe 21-30) */}
      <header className="px-3 pt-3 pb-2 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Link
            to={backHref}
            data-testid="review-header-close-link"
            aria-label={t('review.endSessionAria')}
            className="w-touch h-touch inline-flex items-center justify-center rounded-lg text-text hover:bg-surface-muted no-underline"
          >
            <X size={22} strokeWidth={2} aria-hidden="true" />
          </Link>
          <span className="flex-grow text-base-sm font-semibold">
            {examMode ? t('review.examHeaderTitle') : t('review.headerTitle')}
          </span>
          <span
            data-testid="review-counter"
            className="text-sm text-text-muted tabular-nums pr-2"
          >
            {t('review.progressCounter', {
              current: String(currentIndex + 1),
              total: String(totalCount),
            })}
          </span>
        </div>

        <div className="h-1.5 mx-2 rounded-pill bg-border overflow-hidden">
          <div
            className="h-1.5 bg-ink-solid transition-all"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {examMode && offlineMode && (
          <div
            role="status"
            data-testid="review-exam-offline-banner"
            className="mx-2 px-3 py-2 rounded-lg bg-amber-tint text-amber-text text-xs font-medium"
          >
            {t('review.examOfflineNotice')}
          </div>
        )}
      </header>

      {/* Carta attiva (Ripasso.dc.html righe 32-47) */}
      <main className="flex-grow px-5 py-3 flex flex-col min-h-0">
        <article
          data-testid="review-active-card"
          onClick={() => {
            if (!revealed) {
              setRevealed(true);
            }
          }}
          className={`flex-grow bg-surface border border-border rounded-xl p-5 flex flex-col gap-4 shadow-card ${
            !revealed ? 'cursor-pointer' : ''
          }`}
        >
          {/* Provenienza: libro e posizione (F-50) + badge anticipo esame (F-164) */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="review-card-source"
              className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 bg-surface-muted rounded-pill text-xs text-text-muted"
            >
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-ink-solid inline-block" />
              <span>{sourceLabel}</span>
            </span>
            {activeItem?.examExtra && (
              <span
                data-testid="review-exam-extra-badge"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold"
              >
                <GraduationCap size={13} strokeWidth={2} aria-hidden="true" />
                <span>
                  {t('review.examExtraBadge', {
                    percent: String(
                      Math.round((activeItem.projectedRetrievability ?? 0) * 100)
                    ),
                  })}
                </span>
              </span>
            )}
          </div>

          {/* Fronte della carta (Domanda o Frase con buco Cloze) */}
          <p
            data-testid="review-card-front"
            className="m-0 font-reading text-3xl leading-snug font-semibold text-text"
          >
            {isCloze
              ? clozeSegments.map((seg, idx) =>
                  seg.isCloze ? (
                    revealed ? (
                      <mark
                        key={idx}
                        className="px-1.5 py-0.5 rounded-xs font-semibold text-ink bg-amber/30"
                      >
                        {seg.text}
                      </mark>
                    ) : (
                      <span
                        key={idx}
                        className="inline-block px-2.5 py-0.5 mx-0.5 rounded-xs bg-ink-tint text-ink font-semibold"
                      >
                        […]
                      </span>
                    )
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  )
                )
              : card.front}
          </p>

          {/* Retro + citazione evidenziata + Apri nel libro (Ripasso.dc.html righe 38-45, F-54) */}
          {revealed && (
            <div className="flex flex-col gap-3.5 pt-4 border-t border-dashed border-border-strong">
              <p
                data-testid="review-card-back"
                className="m-0 text-xl leading-snug font-semibold text-ink"
              >
                {card.back}
              </p>

              {card.originQuote && (
                <blockquote
                  className="m-0 px-3 py-2.5 rounded-md font-reading text-base-sm leading-relaxed italic text-text"
                  style={{ backgroundColor: 'rgba(242,181,68,0.18)' }}
                >
                  «{card.originQuote}»
                </blockquote>
              )}

              {(!offlineMode || offlineDocIds.has(card.documentId)) && (
                <Link
                  to={buildCardReaderHref(card)}
                  data-testid="review-open-in-book"
                  onClick={(e) => e.stopPropagation()}
                  className="self-start min-h-touch inline-flex items-center gap-1.5 text-ink text-base-sm font-semibold no-underline hover:underline"
                >
                  <BookOpen size={16} strokeWidth={2} aria-hidden="true" />
                  <span>
                    {card.locator?.kind === 'media'
                      ? t('review.openInVideo')
                      : t('review.openInBook')}
                  </span>
                </Link>
              )}
            </div>
          )}
        </article>
      </main>

      {/* Barra inferiore usabile con una mano: Mostra risposta oppure i 4 livelli FSRS (Ripasso.dc.html righe 49-64) */}
      <footer className="px-5 pt-2 pb-7">
        {revealed ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-text-muted text-center">
              {t('review.ratePrompt')}
            </span>

            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                data-testid="review-rate-1"
                disabled={submitting}
                onClick={() => void handleRate(1)}
                className="min-h-[64px] px-1 flex flex-col items-center justify-center gap-0.5 bg-surface text-danger border border-danger-border rounded-lg cursor-pointer disabled:opacity-50"
              >
                <span className="text-base-sm font-semibold">{t('review.ratings.again')}</span>
                <span className="text-[11px] text-text-muted">
                  {formatFsrsInterval(intervals.againSeconds, locale)}
                </span>
              </button>

              <button
                type="button"
                data-testid="review-rate-2"
                disabled={submitting}
                onClick={() => void handleRate(2)}
                className="min-h-[64px] px-1 flex flex-col items-center justify-center gap-0.5 bg-surface text-text border border-border rounded-lg cursor-pointer disabled:opacity-50"
              >
                <span className="text-base-sm font-semibold">{t('review.ratings.hard')}</span>
                <span className="text-[11px] text-text-muted">
                  {formatFsrsInterval(intervals.hardSeconds, locale)}
                </span>
              </button>

              <button
                type="button"
                data-testid="review-rate-3"
                disabled={submitting}
                onClick={() => void handleRate(3)}
                className="min-h-[64px] px-1 flex flex-col items-center justify-center gap-0.5 bg-ink-solid text-on-ink border-0 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <span className="text-base-sm font-semibold text-on-ink">
                  {t('review.ratings.good')}
                </span>
                <span className="text-[11px] text-on-ink-muted">
                  {formatFsrsInterval(intervals.goodSeconds, locale)}
                </span>
              </button>

              <button
                type="button"
                data-testid="review-rate-4"
                disabled={submitting}
                onClick={() => void handleRate(4)}
                className="min-h-[64px] px-1 flex flex-col items-center justify-center gap-0.5 bg-surface text-text border border-border rounded-lg cursor-pointer disabled:opacity-50"
              >
                <span className="text-base-sm font-semibold">{t('review.ratings.easy')}</span>
                <span className="text-[11px] text-text-muted">
                  {formatFsrsInterval(intervals.easySeconds, locale)}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-testid="review-show-answer"
            onClick={() => setRevealed(true)}
            className="w-full min-h-[56px] rounded-lg border-0 text-md font-semibold cursor-pointer"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            {t('review.showAnswer')}
          </button>
        )}
      </footer>
      </div>
    </div>
  );
}

export default ReviewSessionPage;
