package study.ancora.exam;

import io.github.openspacedrepetition.Scheduler;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import study.ancora.study.StudyDtos;

/**
 * Calcolo puro e deterministico della padronanza prevista alla data dell'esame (F-162, F-163, ADR 0007).
 * Usa i coefficienti FACTOR e DECAY dello Scheduler java-fsrs con giorni frazionari, evitando il troncamento
 * a giorni interi di getCardRetrievability.
 */
public final class ExamMasteryCalculator {

    public static final String LEVEL_SOLID = "SOLID";
    public static final String LEVEL_FADING = "FADING";
    public static final String LEVEL_WEAK = "WEAK";
    public static final String LEVEL_UNSTUDIED = "UNSTUDIED";
    public static final String LEVEL_EMPTY = "EMPTY";

    public static final String KEY_INTRO = "intro";
    public static final String KEY_UNASSIGNED = "unassigned";

    public static final double THRESHOLD_SOLID = 0.90;
    public static final double THRESHOLD_FADING = 0.70;
    public static final double MIN_COVERAGE_FOR_SOLID = 0.80;

    private static final double RELEARNING_MAX_R = 0.69;
    private static final double LEARNING_MAX_R = 0.89;
    private static final double SECONDS_PER_DAY = 86_400.0;

    private static final Pattern EPUB_CFI_SPINE_PATTERN =
            Pattern.compile("epubcfi\\(/6/(\\d+)(?:\\[[^\\]]*\\])?!", Pattern.CASE_INSENSITIVE);

    private ExamMasteryCalculator() {
    }

    public record CardMastery(
            StudyDtos.CardResponse card,
            Double retrievability,
            String level
    ) {
    }

    public record MediaChapterRow(
            int idx,
            long startMs,
            String title
    ) {
    }

    public static Instant resolveTargetInstant(LocalDate examDate, ZoneId userZone, Instant now) {
        Instant nineAm = examDate.atTime(9, 0).atZone(userZone).toInstant();
        return nineAm.isBefore(now) ? now : nineAm;
    }

    public static Double computeRawContinuousRetrievability(
            Scheduler scheduler,
            Instant lastReview,
            Double stability,
            Instant targetInstant
    ) {
        if (lastReview == null || stability == null || stability <= 0.0 || !Double.isFinite(stability)) {
            return null;
        }
        double tDays = Math.max(0.0, Duration.between(lastReview, targetInstant).toSeconds() / SECONDS_PER_DAY);
        double raw = Math.pow(1.0 + scheduler.getFACTOR() * tDays / stability, scheduler.getDECAY());
        if (!Double.isFinite(raw)) {
            return null;
        }
        return Math.clamp(raw, 0.0, 1.0);
    }

    public static CardMastery evaluateCard(
            Scheduler scheduler,
            StudyDtos.CardResponse card,
            Instant targetInstant
    ) {
        Double rawR = computeRawContinuousRetrievability(
                scheduler,
                card.lastReview(),
                card.stability(),
                targetInstant
        );
        if (rawR == null) {
            return new CardMastery(card, null, LEVEL_UNSTUDIED);
        }

        if ("relearning".equalsIgnoreCase(card.state())) {
            double effectiveR = Math.min(rawR, RELEARNING_MAX_R);
            return new CardMastery(card, effectiveR, LEVEL_WEAK);
        }

        if ("learning".equalsIgnoreCase(card.state())) {
            double effectiveR = Math.min(rawR, LEARNING_MAX_R);
            String level = effectiveR >= THRESHOLD_FADING ? LEVEL_FADING : LEVEL_WEAK;
            return new CardMastery(card, effectiveR, level);
        }

        String level = classifyScore(rawR);
        return new CardMastery(card, rawR, level);
    }

    public static ExamDtos.MasterySummaryDto summarize(List<CardMastery> evaluatedCards) {
        if (evaluatedCards == null || evaluatedCards.isEmpty()) {
            return new ExamDtos.MasterySummaryDto(null, LEVEL_EMPTY, 0, 0, 0, 0, 0, 0);
        }

        int total = evaluatedCards.size();
        int solid = 0;
        int fading = 0;
        int weak = 0;
        int unstudied = 0;
        double sumR = 0.0;

        for (CardMastery cm : evaluatedCards) {
            switch (cm.level()) {
                case LEVEL_SOLID -> {
                    solid++;
                    sumR += cm.retrievability();
                }
                case LEVEL_FADING -> {
                    fading++;
                    sumR += cm.retrievability();
                }
                case LEVEL_WEAK -> {
                    weak++;
                    sumR += cm.retrievability();
                }
                default -> unstudied++;
            }
        }

        int studied = solid + fading + weak;
        if (studied == 0) {
            return new ExamDtos.MasterySummaryDto(null, LEVEL_UNSTUDIED, total, 0, 0, 0, 0, unstudied);
        }

        double avg = sumR / studied;
        String level = classifyScore(avg);
        if (LEVEL_SOLID.equals(level) && ((double) studied / total) < MIN_COVERAGE_FOR_SOLID) {
            level = LEVEL_FADING;
        }
        return new ExamDtos.MasterySummaryDto(avg, level, total, studied, solid, fading, weak, unstudied);
    }

    public static List<ExamDtos.ChapterMasteryDto> groupPdfChapters(
            List<ExamDtos.TocEntryInput> tocEntries,
            List<CardMastery> sourceCards
    ) {
        if (tocEntries == null || tocEntries.isEmpty()) {
            return List.of();
        }

        List<ExamDtos.TocEntryInput> sorted = tocEntries.stream()
                .filter(e -> e.pageNumber() != null && e.pageNumber() >= 1)
                .sorted(Comparator.comparingInt(ExamDtos.TocEntryInput::pageNumber))
                .toList();
        if (sorted.isEmpty()) {
            return List.of();
        }

        Map<Integer, ExamDtos.TocEntryInput> dedup = new LinkedHashMap<>();
        for (ExamDtos.TocEntryInput entry : sorted) {
            dedup.putIfAbsent(entry.pageNumber(), entry);
        }
        List<ExamDtos.TocEntryInput> uniqueEntries = new ArrayList<>(dedup.values());

        List<CardMastery> introCards = new ArrayList<>();
        List<CardMastery> unassignedCards = new ArrayList<>();
        List<List<CardMastery>> buckets = new ArrayList<>(uniqueEntries.size());
        for (int i = 0; i < uniqueEntries.size(); i++) {
            buckets.add(new ArrayList<>());
        }

        int firstPage = uniqueEntries.getFirst().pageNumber();
        for (CardMastery cm : sourceCards) {
            Integer page = extractPdfPage(cm.card().locator());
            if (page == null || page < 1) {
                unassignedCards.add(cm);
                continue;
            }
            if (page < firstPage) {
                introCards.add(cm);
                continue;
            }
            int targetIdx = 0;
            for (int i = 0; i < uniqueEntries.size(); i++) {
                if (uniqueEntries.get(i).pageNumber() <= page) {
                    targetIdx = i;
                } else {
                    break;
                }
            }
            buckets.get(targetIdx).add(cm);
        }

        List<ExamDtos.ChapterMasteryDto> result = new ArrayList<>();
        if (!introCards.isEmpty()) {
            result.add(toChapterDto(KEY_INTRO, "Inizio", 1, null, null, summarize(introCards)));
        }
        for (int i = 0; i < uniqueEntries.size(); i++) {
            ExamDtos.TocEntryInput entry = uniqueEntries.get(i);
            result.add(toChapterDto(
                    "p:" + entry.pageNumber(),
                    entry.label(),
                    entry.pageNumber(),
                    null,
                    null,
                    summarize(buckets.get(i))
            ));
        }
        if (!unassignedCards.isEmpty()) {
            result.add(toChapterDto(KEY_UNASSIGNED, "Senza capitolo", null, null, null, summarize(unassignedCards)));
        }
        return result;
    }

    public static List<ExamDtos.ChapterMasteryDto> groupEbookChapters(
            List<ExamDtos.TocEntryInput> tocEntries,
            List<CardMastery> sourceCards
    ) {
        if (tocEntries == null || tocEntries.isEmpty()) {
            return List.of();
        }

        List<ExamDtos.TocEntryInput> sorted = tocEntries.stream()
                .filter(e -> e.sectionIndex() != null && e.sectionIndex() >= 0)
                .sorted(Comparator.comparingInt(ExamDtos.TocEntryInput::sectionIndex))
                .toList();
        if (sorted.isEmpty()) {
            return List.of();
        }

        Map<Integer, ExamDtos.TocEntryInput> dedup = new LinkedHashMap<>();
        for (ExamDtos.TocEntryInput entry : sorted) {
            dedup.putIfAbsent(entry.sectionIndex(), entry);
        }
        List<ExamDtos.TocEntryInput> uniqueEntries = new ArrayList<>(dedup.values());

        List<CardMastery> unassignedCards = new ArrayList<>();
        List<List<CardMastery>> buckets = new ArrayList<>(uniqueEntries.size());
        for (int i = 0; i < uniqueEntries.size(); i++) {
            buckets.add(new ArrayList<>());
        }

        int firstSection = uniqueEntries.getFirst().sectionIndex();
        for (CardMastery cm : sourceCards) {
            Integer section = extractEbookSection(cm.card().locator());
            if (section == null || section < firstSection) {
                unassignedCards.add(cm);
                continue;
            }
            int targetIdx = 0;
            for (int i = 0; i < uniqueEntries.size(); i++) {
                if (uniqueEntries.get(i).sectionIndex() <= section) {
                    targetIdx = i;
                } else {
                    break;
                }
            }
            buckets.get(targetIdx).add(cm);
        }

        List<ExamDtos.ChapterMasteryDto> result = new ArrayList<>();
        for (int i = 0; i < uniqueEntries.size(); i++) {
            ExamDtos.TocEntryInput entry = uniqueEntries.get(i);
            result.add(toChapterDto(
                    "s:" + entry.sectionIndex(),
                    entry.label(),
                    null,
                    entry.sectionIndex(),
                    null,
                    summarize(buckets.get(i))
            ));
        }
        if (!unassignedCards.isEmpty()) {
            result.add(toChapterDto(KEY_UNASSIGNED, "Senza capitolo", null, null, null, summarize(unassignedCards)));
        }
        return result;
    }

    public static List<ExamDtos.ChapterMasteryDto> groupMediaChapters(
            List<MediaChapterRow> chapters,
            List<CardMastery> sourceCards
    ) {
        if (chapters == null || chapters.isEmpty()) {
            return List.of();
        }

        List<MediaChapterRow> sorted = chapters.stream()
                .filter(c -> c.startMs() >= 0)
                .sorted(Comparator.comparingLong(MediaChapterRow::startMs).thenComparingInt(MediaChapterRow::idx))
                .toList();
        if (sorted.isEmpty()) {
            return List.of();
        }

        Map<Long, MediaChapterRow> dedup = new LinkedHashMap<>();
        for (MediaChapterRow ch : sorted) {
            dedup.putIfAbsent(ch.startMs(), ch);
        }
        List<MediaChapterRow> uniqueChapters = new ArrayList<>(dedup.values());

        List<CardMastery> introCards = new ArrayList<>();
        List<CardMastery> unassignedCards = new ArrayList<>();
        List<List<CardMastery>> buckets = new ArrayList<>(uniqueChapters.size());
        for (int i = 0; i < uniqueChapters.size(); i++) {
            buckets.add(new ArrayList<>());
        }

        long firstStartMs = uniqueChapters.getFirst().startMs();
        for (CardMastery cm : sourceCards) {
            Long startMs = extractMediaStartMs(cm.card().locator());
            if (startMs == null || startMs < 0) {
                unassignedCards.add(cm);
                continue;
            }
            if (startMs < firstStartMs) {
                introCards.add(cm);
                continue;
            }
            int targetIdx = 0;
            for (int i = 0; i < uniqueChapters.size(); i++) {
                if (uniqueChapters.get(i).startMs() <= startMs) {
                    targetIdx = i;
                } else {
                    break;
                }
            }
            buckets.get(targetIdx).add(cm);
        }

        List<ExamDtos.ChapterMasteryDto> result = new ArrayList<>();
        if (!introCards.isEmpty()) {
            result.add(toChapterDto(KEY_INTRO, "Inizio", null, null, 0L, summarize(introCards)));
        }
        for (int i = 0; i < uniqueChapters.size(); i++) {
            MediaChapterRow ch = uniqueChapters.get(i);
            result.add(toChapterDto(
                    "m:" + ch.startMs(),
                    ch.title(),
                    null,
                    null,
                    ch.startMs(),
                    summarize(buckets.get(i))
            ));
        }
        if (!unassignedCards.isEmpty()) {
            result.add(toChapterDto(KEY_UNASSIGNED, "Senza capitolo", null, null, null, summarize(unassignedCards)));
        }
        return result;
    }

    static Integer extractEbookSection(Map<String, Object> locator) {
        if (locator == null || locator.isEmpty()) {
            return null;
        }
        if (locator.get("section") instanceof Number n) {
            int sec = n.intValue();
            if (sec >= 0) {
                return sec;
            }
        }
        if (locator.get("cfi") instanceof String cfi && !cfi.isBlank()) {
            Matcher matcher = EPUB_CFI_SPINE_PATTERN.matcher(cfi.trim());
            if (matcher.find()) {
                try {
                    int step = Integer.parseInt(matcher.group(1));
                    if (step >= 2 && step % 2 == 0) {
                        return (step / 2) - 1;
                    }
                } catch (NumberFormatException ignored) {
                    return null;
                }
            }
        }
        return null;
    }

    private static Integer extractPdfPage(Map<String, Object> locator) {
        if (locator == null || locator.isEmpty()) {
            return null;
        }
        if (locator.get("page") instanceof Number n) {
            return n.intValue();
        }
        return null;
    }

    private static Long extractMediaStartMs(Map<String, Object> locator) {
        if (locator == null || locator.isEmpty()) {
            return null;
        }
        if (locator.get("start_ms") instanceof Number n) {
            return n.longValue();
        }
        return null;
    }

    private static String classifyScore(double r) {
        if (r >= THRESHOLD_SOLID) {
            return LEVEL_SOLID;
        }
        if (r >= THRESHOLD_FADING) {
            return LEVEL_FADING;
        }
        return LEVEL_WEAK;
    }

    private static ExamDtos.ChapterMasteryDto toChapterDto(
            String key,
            String label,
            Integer pageNumber,
            Integer sectionIndex,
            Long startMs,
            ExamDtos.MasterySummaryDto s
    ) {
        return new ExamDtos.ChapterMasteryDto(
                key,
                label,
                pageNumber,
                sectionIndex,
                startMs,
                s.avgRetrievability(),
                s.level(),
                s.totalCards(),
                s.studiedCount(),
                s.solidCount(),
                s.fadingCount(),
                s.weakCount(),
                s.unstudiedCount()
        );
    }
}
