package study.ancora.exam;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

/**
 * Calcolo puro e deterministico delle fasi d'esame e del piano di lettura giornaliero per sorgente (F-161).
 */
public final class ReadingPlanCalculator {

    public static final String PHASE_READING = "READING";
    public static final String PHASE_REVIEW_ONLY = "REVIEW_ONLY";
    public static final String PHASE_EXAM_DAY = "EXAM_DAY";
    public static final String PHASE_PAST = "PAST";

    public static final String UNIT_PAGES = "pages";
    public static final String UNIT_PERCENT = "percent";
    public static final String UNIT_MINUTES = "minutes";
    public static final String UNIT_NONE = "none";

    private ReadingPlanCalculator() {
    }

    public record SourcePlan(
            String planUnit,
            Integer remainingUnits,
            Integer dailyTargetUnits
    ) {
    }

    public static int computeDaysLeft(LocalDate todayLocal, LocalDate examDate) {
        return (int) ChronoUnit.DAYS.between(todayLocal, examDate);
    }

    public static String computePhase(int daysLeft, int reviewOnlyDays) {
        if (daysLeft < 0) {
            return PHASE_PAST;
        }
        if (daysLeft == 0) {
            return PHASE_EXAM_DAY;
        }
        if (daysLeft <= reviewOnlyDays) {
            return PHASE_REVIEW_ONLY;
        }
        return PHASE_READING;
    }

    public static int computeReadingDaysLeft(int daysLeft, int reviewOnlyDays) {
        return Math.max(0, daysLeft - reviewOnlyDays);
    }

    public static double normalizeProgress(Double progress) {
        if (progress == null || !Double.isFinite(progress)) {
            return 0.0;
        }
        return Math.clamp(progress, 0.0, 1.0);
    }

    public static SourcePlan computeSourcePlan(
            String renderKind,
            String status,
            Integer pageCount,
            Long durationMs,
            Double progress,
            int readingDaysLeft
    ) {
        if (status == null || !"ready".equalsIgnoreCase(status)) {
            return new SourcePlan(UNIT_NONE, null, null);
        }

        double safeProgress = normalizeProgress(progress);

        if ("pdf".equalsIgnoreCase(renderKind)) {
            if (pageCount != null && pageCount > 0) {
                int currentPage = Math.clamp((int) Math.round(safeProgress * pageCount), 0, pageCount);
                int remainingPages = Math.max(0, pageCount - currentPage);
                int daily = dailyTarget(remainingPages, readingDaysLeft);
                return new SourcePlan(UNIT_PAGES, remainingPages, daily);
            }
            return percentPlan(safeProgress, readingDaysLeft);
        }

        if ("ebook".equalsIgnoreCase(renderKind)) {
            return percentPlan(safeProgress, readingDaysLeft);
        }

        if ("media".equalsIgnoreCase(renderKind)) {
            if (durationMs != null && durationMs > 0) {
                double remainingMs = durationMs * (1.0 - safeProgress);
                int remainingMinutes = Math.max(0, (int) Math.ceil(remainingMs / 60_000.0));
                int daily = dailyTarget(remainingMinutes, readingDaysLeft);
                return new SourcePlan(UNIT_MINUTES, remainingMinutes, daily);
            }
            return new SourcePlan(UNIT_NONE, null, null);
        }

        return new SourcePlan(UNIT_NONE, null, null);
    }

    private static SourcePlan percentPlan(double safeProgress, int readingDaysLeft) {
        int remainingPct = Math.clamp((int) Math.round((1.0 - safeProgress) * 100.0), 0, 100);
        int daily = dailyTarget(remainingPct, readingDaysLeft);
        return new SourcePlan(UNIT_PERCENT, remainingPct, daily);
    }

    private static int dailyTarget(int remainingUnits, int readingDaysLeft) {
        if (remainingUnits <= 0 || readingDaysLeft <= 0) {
            return 0;
        }
        return (int) Math.ceil((double) remainingUnits / readingDaysLeft);
    }
}
