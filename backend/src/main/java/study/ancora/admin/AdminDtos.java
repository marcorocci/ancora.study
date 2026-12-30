package study.ancora.admin;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class AdminDtos {

    private AdminDtos() {
    }

    // --- Segnala un problema (F-63, F-91) ---

    public record CreateFeedbackJsonRequest(
            @Size(max = 24) String category,
            @NotBlank @Size(max = 4000) String body,
            @Size(max = 500) String page,
            @Size(max = 64) String platform,
            String screenshotBase64,
            @Size(max = 64) String screenshotContentType
    ) {
    }

    public record FeedbackResponse(
            UUID id,
            String reporterEmail,
            String category,
            String body,
            boolean hasScreenshot,
            String page,
            String platform,
            String status,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    public record PatchFeedbackRequest(
            @Size(max = 16) String status,
            @Size(max = 24) String category
    ) {
    }

    public record SignedScreenshotResponse(
            String url,
            Instant expiresAt
    ) {
    }

    // --- Utenti e sospensione (F-90) ---

    public record AdminUserItem(
            UUID id,
            String email,
            String displayName,
            String role,
            String status,
            String plan,
            long storageUsedBytes,
            long videoUsedBytes,
            boolean emailVerified,
            boolean onboardingCompleted,
            Instant lastActiveAt,
            Instant createdAt,
            String planTier,
            Instant planExpiresAt
    ) {
    }

    public record PatchAdminUserPlanRequest(
            @NotBlank @Size(max = 16) String plan,
            Instant expiresAt,
            @Size(max = 300) String note
    ) {
    }

    public record AdminUsersListResponse(
            List<AdminUserItem> items,
            long totalCount
    ) {
    }

    public record PatchAdminUserRequest(
            @NotBlank @Size(max = 16) String status
    ) {
    }

    // --- Lavori falliti e Riprova (F-92) ---

    public record AdminJobItem(
            UUID id,
            String type,
            UUID documentId,
            String documentFormat,
            String status,
            int attempts,
            int maxAttempts,
            String error,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    public record AdminJobsListResponse(
            List<AdminJobItem> items
    ) {
    }

    // --- Richieste di rimozione tracciate (F-93) ---

    public record CreateTakedownRequest(
            @NotNull UUID documentId,
            @NotBlank @Email @Size(max = 320) String reporterEmail,
            @NotBlank @Size(max = 2000) String reason,
            Boolean notifyUser
    ) {
    }

    public record PatchTakedownRequest(
            Boolean notifyUser,
            @Size(max = 24) String decision,
            @Size(max = 2000) String decisionNote
    ) {
    }

    public record TakedownResponse(
            UUID id,
            UUID documentId,
            UUID targetUserId,
            String reporterEmail,
            String reason,
            String status,
            String decision,
            String decisionNote,
            Instant contentHiddenAt,
            Instant userNotifiedAt,
            Instant createdAt,
            Instant closedAt
    ) {
    }

    public record TakedownsListResponse(
            List<TakedownResponse> items
    ) {
    }

    // --- Metriche aggregate della beta e Registro di audit (F-90, F-94, F-95) ---

    public record ActivationFunnelDto(
            int windowDays,
            long registeredCount,
            long emailVerifiedCount,
            long firstDocumentCount,
            long firstHighlightCount,
            long firstCardCount,
            long firstReviewCount,
            long mature48hCohortCount,
            long activatedWithin48hCount,
            double activation48hPercent,
            long mature7dCohortCount,
            long retainedDay7Count,
            double retentionDay7Percent,
            long sampleDocumentCount,
            long sampleEngagedCount,
            long sampleToOwnDocumentCount
    ) {
        public ActivationFunnelDto(
                int windowDays,
                long registeredCount,
                long emailVerifiedCount,
                long firstDocumentCount,
                long firstHighlightCount,
                long firstCardCount,
                long firstReviewCount,
                long mature48hCohortCount,
                long activatedWithin48hCount,
                double activation48hPercent,
                long mature7dCohortCount,
                long retainedDay7Count,
                double retentionDay7Percent
        ) {
            this(
                    windowDays,
                    registeredCount,
                    emailVerifiedCount,
                    firstDocumentCount,
                    firstHighlightCount,
                    firstCardCount,
                    firstReviewCount,
                    mature48hCohortCount,
                    activatedWithin48hCount,
                    activation48hPercent,
                    mature7dCohortCount,
                    retainedDay7Count,
                    retentionDay7Percent,
                    0L,
                    0L,
                    0L
            );
        }
    }

    public record BetaMetricsResponse(
            long totalUsers,
            long activeUsersLast7Days,
            double retention7dPercent,
            double dailyReviewsPerActiveUser,
            double documentsWithHighlightPercent,
            double onboardingCompletedPercent,
            double failedProcessingPercent,
            long openBlockingFeedbackCount,
            long openFeedbackCount,
            long failedJobsCount,
            long openTakedownsCount,
            long proUsersCount,
            long sessionPassUsersCount,
            double monthlyProAiSpendUsd,
            long trialUsersCount,
            double todayTrialAiSpendUsd,
            double monthlyTrialAiSpendUsd,
            ActivationFunnelDto activationFunnel,
            long guestDemoActiveCount,
            long guestDemoLaunchesLast30d,
            long guestDemoEngagedLast30d
    ) {
    }

    public record AuditLogItem(
            UUID id,
            UUID adminId,
            String adminEmail,
            String action,
            String targetType,
            String targetId,
            Map<String, Object> details,
            Instant createdAt
    ) {
    }

    public record AuditLogListResponse(
            List<AuditLogItem> items
    ) {
    }
}
