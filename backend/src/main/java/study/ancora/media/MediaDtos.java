package study.ancora.media;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class MediaDtos {

    private MediaDtos() {
    }

    public record YouTubeConnectResponse(
            String authorizationUrl
    ) {
    }

    public record YouTubeStatusResponse(
            boolean connected,
            String channelId,
            String channelTitle
    ) {
    }

    public record AddYouTubeRequest(
            @NotBlank @Size(max = 2048) String url,
            @Size(max = 500) String title
    ) {
    }

    public record ImportMediaUrlRequest(
            @NotBlank @Size(max = 2048) String url,
            @Size(max = 500) String title,
            @Size(max = 32) String subtitleFormat,
            @Size(max = 2_000_000) String subtitleContent
    ) {
    }

    public record UploadTranscriptRequest(
            @Size(max = 32) String format,
            @NotBlank @Size(max = 2_000_000) String content
    ) {
    }

    public record TranscriptSegmentDto(
            UUID id,
            int idx,
            long startMs,
            long endMs,
            String text
    ) {
    }

    public record TranscriptWindowResponse(
            UUID documentId,
            String transcriptStatus,
            String transcriptSource,
            Long durationMs,
            long fromMs,
            long toMs,
            Long nextFromMs,
            int totalSegments,
            List<TranscriptSegmentDto> segments
    ) {
    }

    public record TranscribeRequest(
            Boolean consentConfirmed,
            Boolean force
    ) {
    }

    public record TranscribeResponse(
            UUID documentId,
            boolean dryRun,
            String transcriptStatus,
            boolean hasOpenAiKey,
            boolean consentGranted,
            long durationMs,
            BigDecimal durationMinutes,
            int estimatedChunks,
            BigDecimal ratePerMinuteUsd,
            BigDecimal estimatedCostUsd,
            String model,
            boolean canUseProCredits,
            String billingSource,
            Integer proMinutesRemaining
    ) {
    }

    public record MediaChapterDto(
            UUID id,
            int idx,
            long startMs,
            Long endMs,
            String title,
            String summary,
            String source
    ) {
    }

    public record MediaChaptersResponse(
            UUID documentId,
            List<MediaChapterDto> chapters
    ) {
    }

    public record SuggestChaptersRequest(
            @Size(max = 32) String provider,
            @Size(max = 128) String model
    ) {
    }

    public record SignedMediaVariantResponse(
            String url,
            String requestedVariant,
            String resolvedVariant,
            String contentType,
            Long durationMs,
            Instant expiresAt,
            Long sizeBytes,
            String etag
    ) {
        public SignedMediaVariantResponse(
                String url,
                String requestedVariant,
                String resolvedVariant,
                String contentType,
                Long durationMs,
                Instant expiresAt
        ) {
            this(url, requestedVariant, resolvedVariant, contentType, durationMs, expiresAt, null, null);
        }
    }
}
