package study.ancora.exam;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import io.github.openspacedrepetition.Card;
import io.github.openspacedrepetition.Scheduler;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import study.ancora.study.FsrsEngine;
import study.ancora.study.StudyDtos;

/**
 * Unit test puri per ReadingPlanCalculator e ExamMasteryCalculator (Fase 16, F-161..F-163, ADR 0007).
 */
class ExamCalculatorsUnitTest {

    private final FsrsEngine fsrsEngine = new FsrsEngine();

    @Test
    void F_161_readingPlanPhasesAndPdfExampleExact() {
        LocalDate today = LocalDate.of(2026, 12, 1);

        // Esempio esplicito del criterio di accettazione F-161:
        // PDF 300 pagine al 40%, 10 giorni all'esame, 2 di solo ripasso -> 180 rimanenti, 23 pagine/giorno
        LocalDate examIn10 = today.plusDays(10);
        int daysLeft = ReadingPlanCalculator.computeDaysLeft(today, examIn10);
        assertThat(daysLeft).isEqualTo(10);
        assertThat(ReadingPlanCalculator.computePhase(daysLeft, 2)).isEqualTo(ReadingPlanCalculator.PHASE_READING);
        int readingDays = ReadingPlanCalculator.computeReadingDaysLeft(daysLeft, 2);
        assertThat(readingDays).isEqualTo(8);

        ReadingPlanCalculator.SourcePlan pdfPlan = ReadingPlanCalculator.computeSourcePlan(
                "pdf", "ready", 300, null, 0.40, readingDays
        );
        assertThat(pdfPlan.planUnit()).isEqualTo("pages");
        assertThat(pdfPlan.remainingUnits()).isEqualTo(180);
        assertThat(pdfPlan.dailyTargetUnits()).isEqualTo(23);

        // Tutte e 4 le fasi
        assertThat(ReadingPlanCalculator.computePhase(3, 3)).isEqualTo(ReadingPlanCalculator.PHASE_REVIEW_ONLY);
        assertThat(ReadingPlanCalculator.computePhase(1, 3)).isEqualTo(ReadingPlanCalculator.PHASE_REVIEW_ONLY);
        assertThat(ReadingPlanCalculator.computePhase(0, 3)).isEqualTo(ReadingPlanCalculator.PHASE_EXAM_DAY);
        assertThat(ReadingPlanCalculator.computePhase(-1, 3)).isEqualTo(ReadingPlanCalculator.PHASE_PAST);
        assertThat(ReadingPlanCalculator.computeReadingDaysLeft(2, 3)).isEqualTo(0);
    }

    @Test
    void F_161_readingPlanFallbacksAndEdgeCases() {
        // PDF senza pageCount -> fallback percentuale
        ReadingPlanCalculator.SourcePlan pdfNoPages = ReadingPlanCalculator.computeSourcePlan(
                "pdf", "ready", null, null, 0.25, 5
        );
        assertThat(pdfNoPages.planUnit()).isEqualTo("percent");
        assertThat(pdfNoPages.remainingUnits()).isEqualTo(75);
        assertThat(pdfNoPages.dailyTargetUnits()).isEqualTo(15);

        // Ebook con progress null e > 1.0 clampato
        ReadingPlanCalculator.SourcePlan ebookNull = ReadingPlanCalculator.computeSourcePlan(
                "ebook", "ready", null, null, null, 4
        );
        assertThat(ebookNull.remainingUnits()).isEqualTo(100);
        assertThat(ebookNull.dailyTargetUnits()).isEqualTo(25);

        ReadingPlanCalculator.SourcePlan ebookDone = ReadingPlanCalculator.computeSourcePlan(
                "ebook", "ready", null, null, 1.5, 4
        );
        assertThat(ebookDone.remainingUnits()).isEqualTo(0);
        assertThat(ebookDone.dailyTargetUnits()).isEqualTo(0);

        // Media con durata e senza durata
        ReadingPlanCalculator.SourcePlan mediaPlan = ReadingPlanCalculator.computeSourcePlan(
                "media", "ready", null, 3_600_000L, 0.50, 4
        );
        assertThat(mediaPlan.planUnit()).isEqualTo("minutes");
        assertThat(mediaPlan.remainingUnits()).isEqualTo(30);
        assertThat(mediaPlan.dailyTargetUnits()).isEqualTo(8);

        ReadingPlanCalculator.SourcePlan mediaNoDur = ReadingPlanCalculator.computeSourcePlan(
                "media", "ready", null, null, 0.20, 4
        );
        assertThat(mediaNoDur.planUnit()).isEqualTo("none");
        assertThat(mediaNoDur.remainingUnits()).isNull();
        assertThat(mediaNoDur.dailyTargetUnits()).isNull();

        // Sorgente non ready -> none
        ReadingPlanCalculator.SourcePlan processing = ReadingPlanCalculator.computeSourcePlan(
                "pdf", "processing", 200, null, 0.0, 5
        );
        assertThat(processing.planUnit()).isEqualTo("none");
        assertThat(processing.dailyTargetUnits()).isNull();

        // REVIEW_ONLY con pagine rimanenti -> nessuna divisione per zero, daily = 0
        ReadingPlanCalculator.SourcePlan reviewOnly = ReadingPlanCalculator.computeSourcePlan(
                "pdf", "ready", 200, null, 0.50, 0
        );
        assertThat(reviewOnly.remainingUnits()).isEqualTo(100);
        assertThat(reviewOnly.dailyTargetUnits()).isEqualTo(0);
    }

    @Test
    void F_162_continuousFormulaMatchesJavaFsrsOnIntegerDaysAndProtectsRelearningLearningAndNulls() {
        Scheduler scheduler = fsrsEngine.buildScheduler(new BigDecimal("0.900"));
        Instant lastReview = Instant.parse("2026-12-01T09:00:00Z");
        Instant targetIn5Days = lastReview.plus(5, ChronoUnit.DAYS);

        StudyDtos.CardResponse reviewCard = sampleCard(
                Map.of("kind", "pdf", "page", 10),
                "review",
                12.5,
                5.0,
                lastReview,
                lastReview.plus(10, ChronoUnit.DAYS)
        );
        ExamMasteryCalculator.CardMastery evaluated = ExamMasteryCalculator.evaluateCard(
                scheduler, reviewCard, targetIn5Days
        );
        Card fsrsCard = FsrsEngine.toFsrsCard(FsrsEngine.CardSnapshot.fromCardResponse(reviewCard));
        double expectedLibraryR = scheduler.getCardRetrievability(fsrsCard, targetIn5Days);
        assertThat(evaluated.retrievability()).isCloseTo(expectedLibraryR, within(1e-12));

        // B1: carta sbagliata ("Again" -> relearning, stability bassa) a 14 ore dall'esame (< 24h)
        // NON deve mai risultare SOLID 100%, ma WEAK con effectiveR < 0.70!
        Instant reviewedToday = Instant.parse("2026-12-09T18:00:00Z");
        Instant examTomorrow9Am = LocalDate.of(2026, 12, 10)
                .atTime(9, 0)
                .atZone(ZoneId.of("Europe/Rome"))
                .toInstant();
        StudyDtos.CardResponse relearningCard = sampleCard(
                Map.of("kind", "pdf", "page", 12),
                "relearning",
                0.21,
                7.2,
                reviewedToday,
                reviewedToday.plusSeconds(600)
        );
        ExamMasteryCalculator.CardMastery relearningEval = ExamMasteryCalculator.evaluateCard(
                scheduler, relearningCard, examTomorrow9Am
        );
        assertThat(relearningEval.level()).isEqualTo(ExamMasteryCalculator.LEVEL_WEAK);
        assertThat(relearningEval.retrievability()).isLessThan(0.70);

        // Anche su un gruppo di 1 sola carta relearning (EXAM_DAY, t=0), il gruppo resta WEAK!
        ExamDtos.MasterySummaryDto relearningGroup = ExamMasteryCalculator.summarize(List.of(
                ExamMasteryCalculator.evaluateCard(scheduler, relearningCard, reviewedToday)
        ));
        assertThat(relearningGroup.level()).isEqualTo(ExamMasteryCalculator.LEVEL_WEAK);

        // Carta in learning con R teorica alta -> al massimo FADING, mai SOLID
        StudyDtos.CardResponse learningCard = sampleCard(
                Map.of("kind", "pdf", "page", 15),
                "learning",
                5.0,
                5.0,
                reviewedToday,
                reviewedToday.plusSeconds(600)
        );
        ExamMasteryCalculator.CardMastery learningEval = ExamMasteryCalculator.evaluateCard(
                scheduler, learningCard, reviewedToday.plus(2, ChronoUnit.HOURS)
        );
        assertThat(learningEval.level()).isEqualTo(ExamMasteryCalculator.LEVEL_FADING);
        assertThat(learningEval.retrievability()).isLessThan(0.90);

        // Guardie su lastReview null, stability null / 0 / negativa / NaN -> UNSTUDIED senza NPE
        for (StudyDtos.CardResponse edge : List.of(
                sampleCard(Map.of("kind", "pdf", "page", 1), "new", null, null, null, lastReview),
                sampleCard(Map.of("kind", "pdf", "page", 1), "review", null, 5.0, lastReview, lastReview),
                sampleCard(Map.of("kind", "pdf", "page", 1), "review", 0.0, 5.0, lastReview, lastReview),
                sampleCard(Map.of("kind", "pdf", "page", 1), "review", -2.0, 5.0, lastReview, lastReview),
                sampleCard(Map.of("kind", "pdf", "page", 1), "review", Double.NaN, 5.0, lastReview, lastReview)
        )) {
            ExamMasteryCalculator.CardMastery res = ExamMasteryCalculator.evaluateCard(
                    scheduler, edge, targetIn5Days
            );
            assertThat(res.level()).isEqualTo(ExamMasteryCalculator.LEVEL_UNSTUDIED);
            assertThat(res.retrievability()).isNull();
        }
    }

    @Test
    void F_162_B7_groupMasteryLevelsEmptyUnstudiedAndCoverageCap() {
        assertThat(ExamMasteryCalculator.summarize(List.of()).level()).isEqualTo(ExamMasteryCalculator.LEVEL_EMPTY);

        StudyDtos.CardResponse dummy = sampleCard(Map.of("kind", "pdf", "page", 1), "new", null, null, null, Instant.now());
        ExamMasteryCalculator.CardMastery unstudied = new ExamMasteryCalculator.CardMastery(dummy, null, ExamMasteryCalculator.LEVEL_UNSTUDIED);
        ExamMasteryCalculator.CardMastery solid = new ExamMasteryCalculator.CardMastery(dummy, 0.96, ExamMasteryCalculator.LEVEL_SOLID);

        // Tutte UNSTUDIED
        ExamDtos.MasterySummaryDto allUnstudied = ExamMasteryCalculator.summarize(List.of(unstudied, unstudied));
        assertThat(allUnstudied.level()).isEqualTo(ExamMasteryCalculator.LEVEL_UNSTUDIED);
        assertThat(allUnstudied.avgRetrievability()).isNull();
        assertThat(allUnstudied.studiedCount()).isEqualTo(0);

        // 1 SOLID + 9 UNSTUDIED (copertura 10% < 80%) -> degradata a FADING
        ExamDtos.MasterySummaryDto lowCoverage = ExamMasteryCalculator.summarize(List.of(
                solid, unstudied, unstudied, unstudied, unstudied,
                unstudied, unstudied, unstudied, unstudied, unstudied
        ));
        assertThat(lowCoverage.studiedCount()).isEqualTo(1);
        assertThat(lowCoverage.totalCards()).isEqualTo(10);
        assertThat(lowCoverage.avgRetrievability()).isCloseTo(0.96, within(1e-9));
        assertThat(lowCoverage.level()).isEqualTo(ExamMasteryCalculator.LEVEL_FADING);

        // 8 SOLID + 2 UNSTUDIED (copertura 80%) -> SOLID
        ExamDtos.MasterySummaryDto highCoverage = ExamMasteryCalculator.summarize(List.of(
                solid, solid, solid, solid, solid, solid, solid, solid, unstudied, unstudied
        ));
        assertThat(highCoverage.studiedCount()).isEqualTo(8);
        assertThat(highCoverage.level()).isEqualTo(ExamMasteryCalculator.LEVEL_SOLID);
    }

    @Test
    void F_163_chapterGroupingPdfEbookCfiAndMediaChapters() {
        StudyDtos.CardResponse pdfIntro = sampleCard(Map.of("kind", "pdf", "page", 2), "review", 10.0, 5.0, Instant.now(), Instant.now());
        StudyDtos.CardResponse pdfCh1 = sampleCard(Map.of("kind", "pdf", "page", 15), "review", 10.0, 5.0, Instant.now(), Instant.now());
        StudyDtos.CardResponse pdfCh2 = sampleCard(Map.of("kind", "pdf", "page", 40), "review", 10.0, 5.0, Instant.now(), Instant.now());

        // Outline PDF fuori ordine e con pagina duplicata -> ordinamento stabile + prima occorrenza
        List<ExamDtos.ChapterMasteryDto> pdfChapters = ExamMasteryCalculator.groupPdfChapters(
                List.of(
                        new ExamDtos.TocEntryInput("Capitolo 2", 30, null),
                        new ExamDtos.TocEntryInput("Capitolo 1", 10, null),
                        new ExamDtos.TocEntryInput("Sottocapitolo 1.1 stessa pagina", 10, null)
                ),
                List.of(
                        new ExamMasteryCalculator.CardMastery(pdfIntro, 0.95, ExamMasteryCalculator.LEVEL_SOLID),
                        new ExamMasteryCalculator.CardMastery(pdfCh1, 0.80, ExamMasteryCalculator.LEVEL_FADING),
                        new ExamMasteryCalculator.CardMastery(pdfCh2, 0.50, ExamMasteryCalculator.LEVEL_WEAK)
                )
        );
        assertThat(pdfChapters).extracting(ExamDtos.ChapterMasteryDto::key)
                .containsExactly("intro", "p:10", "p:30");
        assertThat(pdfChapters.get(1).label()).isEqualTo("Capitolo 1");
        assertThat(pdfChapters.get(1).totalCards()).isEqualTo(1);
        assertThat(pdfChapters.get(2).totalCards()).isEqualTo(1);

        // Ebook con section esplicita e CFI con ID assertion opzionale epubcfi(/6/6[ch2]!/4/2) -> section = 2
        StudyDtos.CardResponse ebookBySec = sampleCard(
                Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2)", "section", 0),
                "review", 10.0, 5.0, Instant.now(), Instant.now()
        );
        StudyDtos.CardResponse ebookByCfi = sampleCard(
                Map.of("kind", "ebook", "cfi", "epubcfi(/6/6[chap02]!/4/2/1:0)"),
                "review", 10.0, 5.0, Instant.now(), Instant.now()
        );
        StudyDtos.CardResponse ebookUnknown = sampleCard(
                Map.of("kind", "ebook", "cfi", "epubcfi(/invalid)"),
                "review", 10.0, 5.0, Instant.now(), Instant.now()
        );
        List<ExamDtos.ChapterMasteryDto> ebookChapters = ExamMasteryCalculator.groupEbookChapters(
                List.of(
                        new ExamDtos.TocEntryInput("Cap 0", null, 0),
                        new ExamDtos.TocEntryInput("Cap 0 sottovoce", null, 0),
                        new ExamDtos.TocEntryInput("Cap 2", null, 2)
                ),
                List.of(
                        new ExamMasteryCalculator.CardMastery(ebookBySec, 0.92, ExamMasteryCalculator.LEVEL_SOLID),
                        new ExamMasteryCalculator.CardMastery(ebookByCfi, 0.75, ExamMasteryCalculator.LEVEL_FADING),
                        new ExamMasteryCalculator.CardMastery(ebookUnknown, 0.60, ExamMasteryCalculator.LEVEL_WEAK)
                )
        );
        assertThat(ebookChapters).extracting(ExamDtos.ChapterMasteryDto::key)
                .containsExactly("s:0", "s:2", "unassigned");
        assertThat(ebookChapters.get(0).label()).isEqualTo("Cap 0");
        assertThat(ebookChapters.get(1).totalCards()).isEqualTo(1);
        assertThat(ebookChapters.get(2).totalCards()).isEqualTo(1);

        // Media chapters ordinati per start_ms, idx (duplicati deduplicati)
        StudyDtos.CardResponse mediaCard = sampleCard(
                Map.of("kind", "media", "start_ms", 125_000L),
                "review", 10.0, 5.0, Instant.now(), Instant.now()
        );
        List<ExamDtos.ChapterMasteryDto> mediaChapters = ExamMasteryCalculator.groupMediaChapters(
                List.of(
                        new ExamMasteryCalculator.MediaChapterRow(1, 60_000L, "Parte B"),
                        new ExamMasteryCalculator.MediaChapterRow(0, 60_000L, "Parte A prima"),
                        new ExamMasteryCalculator.MediaChapterRow(2, 180_000L, "Parte C")
                ),
                List.of(new ExamMasteryCalculator.CardMastery(mediaCard, 0.85, ExamMasteryCalculator.LEVEL_FADING))
        );
        assertThat(mediaChapters).extracting(ExamDtos.ChapterMasteryDto::key)
                .containsExactly("m:60000", "m:180000");
        assertThat(mediaChapters.get(0).label()).isEqualTo("Parte A prima");
        assertThat(mediaChapters.get(0).totalCards()).isEqualTo(1);
        assertThat(mediaChapters.get(1).totalCards()).isEqualTo(0);
        assertThat(mediaChapters.get(1).level()).isEqualTo(ExamMasteryCalculator.LEVEL_EMPTY);
    }

    @Test
    void F_162_targetInstantRespectsUserTimezoneAndClampsToNowAfter9Am() {
        ZoneId rome = ZoneId.of("Europe/Rome");
        LocalDate examDate = LocalDate.of(2026, 12, 10);

        Instant before = Instant.parse("2026-12-09T12:00:00Z");
        Instant resolvedFuture = ExamMasteryCalculator.resolveTargetInstant(examDate, rome, before);
        assertThat(resolvedFuture).isEqualTo(examDate.atTime(9, 0).atZone(rome).toInstant());

        Instant afterNine = Instant.parse("2026-12-10T11:30:00Z");
        Instant resolvedPast = ExamMasteryCalculator.resolveTargetInstant(examDate, rome, afterNine);
        assertThat(resolvedPast).isEqualTo(afterNine);
    }

    private static StudyDtos.CardResponse sampleCard(
            Map<String, Object> locator,
            String state,
            Double stability,
            Double difficulty,
            Instant lastReview,
            Instant due
    ) {
        Instant now = Instant.parse("2026-12-01T08:00:00Z");
        return new StudyDtos.CardResponse(
                UUID.randomUUID(),
                UUID.randomUUID(),
                "Manuale Test",
                null,
                "qa",
                "Domanda",
                "Risposta",
                null,
                locator,
                "",
                due,
                stability,
                difficulty,
                null,
                0,
                0,
                lastReview == null ? 0 : 1,
                0,
                state,
                lastReview,
                now,
                now,
                null
        );
    }
}
