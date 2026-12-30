package study.ancora.ai;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Contratti REST per chiavi BYOK, modelli, azioni AI in streaming SSE, stima capitoli,
 * proposte di flashcard, registro d'uso e traduzione della selezione (F-36, F-40..F-49, NF-04, NF-11, NF-12).
 */
public final class AiDtos {

    private AiDtos() {
    }

    public record SaveApiKeyRequest(
            @NotBlank @Size(min = 8, max = 512) String apiKey
    ) {
        @Override
        public String toString() {
            return "SaveApiKeyRequest[apiKey=[REDACTED]]";
        }
    }

    public record ApiKeyResponse(
            String provider,
            String last4,
            Instant verifiedAt,
            Instant updatedAt
    ) {
    }

    public record AiKeysListResponse(
            List<ApiKeyResponse> keys,
            String defaultProvider,
            String defaultModel,
            boolean proIncludedAvailable,
            boolean proTranscriptionAvailable,
            String aiBillingMode,
            String proDefaultModel,
            List<AiModelOption> proModels,
            study.ancora.billing.BillingDtos.ProAiBudgetDto proBudget,
            boolean trialAiAvailable,
            String trialDefaultModel,
            List<AiModelOption> trialModels,
            study.ancora.billing.BillingDtos.TrialAiBudgetDto trialBudget,
            boolean proCheckoutEnabled
    ) {
    }

    public record AiModelOption(
            String id,
            String name,
            String provider,
            BigDecimal inputCostPerMillionUsd,
            BigDecimal outputCostPerMillionUsd,
            Boolean vision
    ) {
        public AiModelOption(
                String id,
                String name,
                String provider,
                BigDecimal inputCostPerMillionUsd,
                BigDecimal outputCostPerMillionUsd
        ) {
            this(id, name, provider, inputCostPerMillionUsd, outputCostPerMillionUsd, null);
        }
    }

    public record AiModelsResponse(
            String provider,
            List<AiModelOption> models
    ) {
    }

    public record AiActionRequest(
            UUID documentId,
            UUID projectId,
            @Size(max = 32) String projectScopeMode,
            @NotBlank @Size(max = 32) String action,
            @Size(max = 20_000) String selection,
            @Size(max = 120_000) String context,
            @Size(max = 500_000) String chapterText,
            @Size(max = 300) String chapterTitle,
            @Size(max = 2_000) String question,
            @Size(max = 2_200_000) String imageDataUrl,
            @Size(max = 16) String targetLanguage,
            @Size(max = 16) String responseLanguage,
            Map<String, Object> locator,
            @Size(max = 32) String provider,
            @Size(max = 128) String model
    ) {
        public AiActionRequest(
                UUID documentId,
                String action,
                String selection,
                String context,
                String chapterText,
                String chapterTitle,
                String question,
                String imageDataUrl,
                String targetLanguage,
                String responseLanguage,
                Map<String, Object> locator,
                String provider,
                String model
        ) {
            this(
                    documentId,
                    null,
                    null,
                    action,
                    selection,
                    context,
                    chapterText,
                    chapterTitle,
                    question,
                    imageDataUrl,
                    targetLanguage,
                    responseLanguage,
                    locator,
                    provider,
                    model
            );
        }

        public AiActionRequest(
                UUID documentId,
                String action,
                String selection,
                String context,
                String chapterText,
                String chapterTitle,
                String question,
                String targetLanguage,
                String responseLanguage,
                Map<String, Object> locator,
                String provider,
                String model
        ) {
            this(
                    documentId,
                    null,
                    null,
                    action,
                    selection,
                    context,
                    chapterText,
                    chapterTitle,
                    question,
                    null,
                    targetLanguage,
                    responseLanguage,
                    locator,
                    provider,
                    model
            );
        }

        @Override
        public String toString() {
            return "AiActionRequest[documentId=" + documentId + ", projectId=" + projectId
                    + ", projectScopeMode=" + projectScopeMode + ", action=" + action
                    + ", selection=[REDACTED], context=[REDACTED], question=[REDACTED], imageDataUrl=[REDACTED]]";
        }
    }

    public record AiChapterEstimateRequest(
            @NotNull UUID documentId,
            @NotBlank @Size(max = 32) String action,
            @Size(max = 500_000) String chapterText,
            @Size(max = 32) String provider,
            @Size(max = 128) String model
    ) {
        @Override
        public String toString() {
            return "AiChapterEstimateRequest[documentId=" + documentId + ", action=" + action + "]";
        }
    }

    public record AiChapterEstimateResponse(
            int wordCount,
            int chunkCount,
            boolean chunked,
            int estimatedInputTokens,
            int estimatedOutputTokens,
            BigDecimal estimatedCostUsd,
            String provider,
            String model
    ) {
    }

    public record AiStreamMetaEvent(
            UUID requestId,
            String action,
            String provider,
            String providerLabel,
            String model,
            String responseLanguage,
            String passageUsed,
            int chunkCount,
            String billingSource
    ) {
    }

    public record AiStreamDeltaEvent(
            String delta
    ) {
    }

    public record AiStreamDoneEvent(
            UUID requestId,
            int inputTokens,
            int outputTokens,
            String status
    ) {
    }

    public record AiStreamErrorEvent(
            String code,
            String message
    ) {
    }

    public record SuggestCardsRequest(
            @NotNull UUID documentId,
            UUID highlightId,
            @NotBlank @Size(max = 20_000) String quote,
            @Size(max = 5_000) String note,
            @Size(max = 30_000) String context,
            @Size(max = 16) String responseLanguage,
            @Size(max = 32) String provider,
            @Size(max = 128) String model
    ) {
        @Override
        public String toString() {
            return "SuggestCardsRequest[documentId=" + documentId + ", quote=[REDACTED]]";
        }
    }

    public record ProposedCardDto(
            String type,
            String front,
            String back
    ) {
    }

    public record SuggestCardsResponse(
            String provider,
            String model,
            String responseLanguage,
            List<ProposedCardDto> cards
    ) {
    }

    public record TranslateRequest(
            UUID documentId,
            @NotBlank @Size(max = 5_000) String text,
            @Size(max = 16) String from,
            @Size(max = 16) String to
    ) {
        @Override
        public String toString() {
            return "TranslateRequest[documentId=" + documentId + ", text=[REDACTED], from=" + from + ", to=" + to + "]";
        }
    }

    public record TranslateResponse(
            String translation,
            String definition,
            String sourceLanguage,
            String targetLanguage,
            String engine,
            String engineLabel,
            boolean cached
    ) {
    }

    public record AiModelUsageBreakdown(
            String provider,
            String model,
            long requestCount,
            long inputTokens,
            long outputTokens
    ) {
    }

    public record AiUsageEntryDto(
            UUID id,
            UUID documentId,
            String action,
            String provider,
            String model,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status,
            Instant createdAt,
            String billingSource,
            long estimatedCostMicros
    ) {
    }

    public record AiBillingSourceBreakdown(
            String billingSource,
            long requestCount,
            long estimatedCostMicros
    ) {
    }

    public record AiUsageSummaryResponse(
            long totalRequests,
            long totalInputTokens,
            long totalOutputTokens,
            List<AiModelUsageBreakdown> byModel,
            List<AiUsageEntryDto> recent,
            List<AiBillingSourceBreakdown> byBillingSource,
            long proCycleSpentMicros
    ) {
    }
}
