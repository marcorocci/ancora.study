package study.ancora.exam;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import study.ancora.study.StudyDtos;

/**
 * Contratti REST per la Modalità Esame sui Progetti di Studio (Fase 16, ADR 0007, F-160..F-165, NF-12).
 * I DTO di risposta mantengono i campi nullable espliciti in JSON (es. examExtraCapDaily = null per illimitato).
 */
public final class ExamDtos {

    private ExamDtos() {
    }

    public record UpsertExamRequest(
            String title,
            LocalDate examDate,
            Integer reviewOnlyDays
    ) {
        @Override
        public String toString() {
            return "UpsertExamRequest[title=[REDACTED], examDate=" + examDate
                    + ", reviewOnlyDays=" + reviewOnlyDays + "]";
        }
    }

    public record ExamConfigResponse(
            UUID id,
            UUID projectId,
            String projectTitle,
            String title,
            LocalDate examDate,
            int reviewOnlyDays,
            int daysLeft,
            String phase,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    public record MasterySummaryDto(
            Double avgRetrievability,
            String level,
            int totalCards,
            int studiedCount,
            int solidCount,
            int fadingCount,
            int weakCount,
            int unstudiedCount
    ) {
    }

    public record ChapterMasteryDto(
            String key,
            String label,
            Integer pageNumber,
            Integer sectionIndex,
            Long startMs,
            Double avgRetrievability,
            String level,
            int totalCards,
            int studiedCount,
            int solidCount,
            int fadingCount,
            int weakCount,
            int unstudiedCount
    ) {
    }

    public record ExamSourceOverviewDto(
            UUID documentId,
            String title,
            String renderKind,
            String status,
            String planUnit,
            Integer remainingUnits,
            Integer dailyTargetUnits,
            Double readingProgress,
            boolean tocAvailable,
            MasterySummaryDto mastery,
            List<ChapterMasteryDto> chapters
    ) {
    }

    public record ExamOverviewResponse(
            ExamConfigResponse exam,
            LocalDate todayLocal,
            int readingDaysLeft,
            int dueCardsCount,
            int examExtraTotal,
            int examExtraAtRiskTotal,
            Integer examExtraRemainingToday,
            Integer examExtraCapDaily,
            MasterySummaryDto overallMastery,
            List<ExamSourceOverviewDto> sources
    ) {
    }

    public record ExamQueueItemResponse(
            StudyDtos.CardResponse card,
            StudyDtos.RatingIntervalsDto intervals,
            boolean examExtra,
            Double projectedRetrievability
    ) {
    }

    public record ExamQueueResponse(
            int dueTotal,
            int examExtraTotal,
            int examExtraAtRiskTotal,
            Integer examExtraRemainingToday,
            Integer examExtraCapDaily,
            String phase,
            int estimatedMinutes,
            int documentCount,
            List<ExamQueueItemResponse> items
    ) {
    }

    public record TocEntryInput(
            String label,
            Integer pageNumber,
            Integer sectionIndex
    ) {
        @Override
        public String toString() {
            return "TocEntryInput[label=[REDACTED], pageNumber=" + pageNumber
                    + ", sectionIndex=" + sectionIndex + "]";
        }
    }

    public record SaveDocumentTocRequest(
            List<TocEntryInput> items
    ) {
        @Override
        public String toString() {
            return "SaveDocumentTocRequest[items=" + (items != null ? items.size() : 0) + "]";
        }
    }

    public record ExamExportDto(
            UUID id,
            UUID projectId,
            String projectTitle,
            String title,
            LocalDate examDate,
            int reviewOnlyDays,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    public record DocumentTocExportDto(
            UUID documentId,
            String tocHash,
            List<TocEntryInput> items,
            Instant updatedAt
    ) {
    }
}
