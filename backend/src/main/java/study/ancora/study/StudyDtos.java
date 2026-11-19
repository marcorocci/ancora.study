package study.ancora.study;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class StudyDtos {

    private StudyDtos() {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record CardResponse(
            UUID id,
            UUID documentId,
            String documentTitle,
            UUID highlightId,
            String type,
            String front,
            String back,
            String originQuote,
            Map<String, Object> locator,
            String locationLabel,
            Instant due,
            Double stability,
            Double difficulty,
            Integer step,
            int elapsedDays,
            int scheduledDays,
            int reps,
            int lapses,
            String state,
            Instant lastReview,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt
    ) {
    }

    public record CreateCardRequest(
            UUID id,
            @NotNull UUID documentId,
            UUID highlightId,
            @NotBlank @Size(max = 16) String type,
            @NotBlank @Size(max = 5000) String front,
            @NotBlank @Size(max = 10000) String back,
            @Size(max = 10000) String originQuote,
            @NotEmpty Map<String, Object> locator,
            Instant clientUpdatedAt
    ) {
    }

    public record PatchCardRequest(
            @Size(max = 16) String type,
            @Size(max = 5000) String front,
            @Size(max = 10000) String back,
            @Size(max = 10000) String originQuote,
            Map<String, Object> locator,
            Instant clientUpdatedAt
    ) {
    }

    public record RatingIntervalsDto(
            long againSeconds,
            long hardSeconds,
            long goodSeconds,
            long easySeconds
    ) {
    }

    public record ReviewQueueItemResponse(
            CardResponse card,
            RatingIntervalsDto intervals
    ) {
    }

    public record ReviewQueueResponse(
            int dueTotal,
            int estimatedMinutes,
            int documentCount,
            List<ReviewQueueItemResponse> items
    ) {
    }

    public record SubmitReviewRequest(
            UUID id,
            @Min(1) @Max(4) int rating,
            @PositiveOrZero int durationMs,
            Instant reviewedAt
    ) {
    }

    public record SubmitReviewResponse(
            CardResponse card,
            UUID reviewLogId,
            Instant reviewedAt,
            RatingIntervalsDto intervals
    ) {
    }

    public record DocumentCardSummaryDto(
            UUID documentId,
            String title,
            boolean hasCover,
            String renderKind,
            long totalCards,
            long dueCards
    ) {
    }

    public record DailyReviewCountDto(
            LocalDate date,
            long count
    ) {
    }

    public record ReviewStatsResponse(
            long dueTodayCount,
            long totalCardsCount,
            int estimatedMinutes,
            int dueDocumentCount,
            long reviewedLast30Days,
            List<DocumentCardSummaryDto> byDocument,
            List<DailyReviewCountDto> last30Days
    ) {
    }

    public record VapidPublicKeyResponse(
            String publicKey
    ) {
    }

    public record CreatePushSubscriptionRequest(
            @NotBlank @Size(max = 2000) String endpoint,
            @NotBlank @Size(max = 255) String p256dh,
            @NotBlank @Size(max = 255) String auth,
            @Size(max = 500) String userAgent
    ) {
    }

    public record PushSubscriptionResponse(
            UUID id,
            String endpoint,
            Instant createdAt
    ) {
    }

    public record UnsubscribeReminderRequest(
            @NotBlank @Size(max = 500) String token
    ) {
    }

    public record UnsubscribeReminderResponse(
            boolean unsubscribed
    ) {
    }
}
