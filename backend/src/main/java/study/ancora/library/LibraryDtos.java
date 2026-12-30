package study.ancora.library;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class LibraryDtos {

    private LibraryDtos() {
    }

    public record TagResponse(
            UUID id,
            String name,
            long documentCount
    ) {
    }

    public record CreateOrUpdateTagRequest(
            @NotBlank @Size(max = 80) String name
    ) {
    }

    public record AssignTagsRequest(
            @NotNull List<UUID> tagIds
    ) {
    }

    public record DocumentResponse(
            UUID id,
            String title,
            String author,
            String language,
            String originalFormat,
            String renderKind,
            String category,
            boolean hasCover,
            long sizeBytes,
            Integer pageCount,
            double progress,
            Map<String, Object> readingLocator,
            long highlightCount,
            long noteCount,
            long cardCount,
            String status,
            String error,
            String mediaSource,
            String youtubeVideoId,
            String sourceUrl,
            Long durationMs,
            boolean hasAudioTrack,
            boolean hasLowVideo,
            String transcriptStatus,
            String transcriptSource,
            Instant transcriptUpdatedAt,
            String ocrStatus,
            String ocrLanguage,
            int ocrPagesMissingText,
            int ocrPagesDone,
            boolean ocrCancelRequested,
            String ocrError,
            Instant ocrCompletedAt,
            int renderVersion,
            @JsonProperty("isSample") boolean isSample,
            List<TagSummary> tags,
            Instant lastOpenedAt,
            Instant createdAt
    ) {
        public static DocumentResponse fromEntity(DocumentEntity doc, List<TagSummary> tags) {
            return fromEntity(doc, tags, 0.0, null, 0L, 0L, 0L, null);
        }

        public static DocumentResponse fromEntity(
                DocumentEntity doc,
                List<TagSummary> tags,
                double progress,
                Map<String, Object> readingLocator
        ) {
            return fromEntity(doc, tags, progress, readingLocator, 0L, 0L, 0L, null);
        }

        public static DocumentResponse fromEntity(
                DocumentEntity doc,
                List<TagSummary> tags,
                double progress,
                Map<String, Object> readingLocator,
                long highlightCount,
                long noteCount
        ) {
            return fromEntity(doc, tags, progress, readingLocator, highlightCount, noteCount, 0L, null);
        }

        public static DocumentResponse fromEntity(
                DocumentEntity doc,
                List<TagSummary> tags,
                double progress,
                Map<String, Object> readingLocator,
                long highlightCount,
                long noteCount,
                long cardCount
        ) {
            return fromEntity(doc, tags, progress, readingLocator, highlightCount, noteCount, cardCount, null);
        }

        public static DocumentResponse fromEntity(
                DocumentEntity doc,
                List<TagSummary> tags,
                double progress,
                Map<String, Object> readingLocator,
                long highlightCount,
                long noteCount,
                long cardCount,
                Instant transcriptUpdatedAt
        ) {
            String category = SupportedFormat.fromExtension("x." + doc.getOriginalFormat())
                    .map(SupportedFormat::category)
                    .orElse("media".equals(doc.getRenderKind()) ? "media" : "document");

            return new DocumentResponse(
                    doc.getId(),
                    doc.getTitle(),
                    doc.getAuthor(),
                    doc.getLanguage(),
                    doc.getOriginalFormat(),
                    doc.getRenderKind(),
                    category,
                    doc.getCoverKey() != null && !doc.getCoverKey().isBlank(),
                    doc.getSizeBytes(),
                    doc.getPageCount(),
                    progress,
                    readingLocator,
                    highlightCount,
                    noteCount,
                    cardCount,
                    doc.getStatus(),
                    doc.getError(),
                    doc.getMediaSource(),
                    doc.getYoutubeVideoId(),
                    doc.getSourceUrl(),
                    doc.getDurationMs(),
                    doc.getAudioKey() != null && !doc.getAudioKey().isBlank(),
                    doc.getVideoLowKey() != null && !doc.getVideoLowKey().isBlank(),
                    doc.getTranscriptStatus(),
                    doc.getTranscriptSource(),
                    transcriptUpdatedAt,
                    doc.getOcrStatus() != null ? doc.getOcrStatus() : "none",
                    doc.getOcrLanguage(),
                    Math.max(0, doc.getOcrPagesMissingText()),
                    Math.max(0, doc.getOcrPagesDone()),
                    doc.isOcrCancelRequested(),
                    doc.getOcrError(),
                    doc.getOcrCompletedAt(),
                    Math.max(1, doc.getRenderVersion()),
                    doc.getSampleKey() != null && !doc.getSampleKey().isBlank(),
                    tags,
                    doc.getLastOpenedAt(),
                    doc.getCreatedAt()
            );
        }
    }

    public record TagSummary(
            UUID id,
            String name
    ) {
    }

    public record DocumentPageResponse(
            List<DocumentResponse> items,
            String nextCursor,
            long totalCount
    ) {
    }

    public record PatchDocumentRequest(
            @Size(min = 1, max = 500) String title,
            @Size(max = 300) String author,
            @Size(min = 2, max = 16) String language
    ) {
    }

    public record SavePositionRequest(
            @NotEmpty Map<String, Object> locator,
            @DecimalMin("0.0") @DecimalMax("1.0") double progress,
            Instant clientUpdatedAt
    ) {
    }

    public record ReadingPositionResponse(
            UUID documentId,
            Map<String, Object> locator,
            double progress,
            Instant updatedAt
    ) {
    }

    public record SignedContentUrlResponse(
            String url,
            String renderKind,
            String originalFormat,
            long sizeBytes,
            Instant expiresAt,
            String etag
    ) {
        public SignedContentUrlResponse(
                String url,
                String renderKind,
                String originalFormat,
                long sizeBytes,
                Instant expiresAt
        ) {
            this(url, renderKind, originalFormat, sizeBytes, expiresAt, null);
        }
    }

    public record RequestOcrRequest(
            @Size(max = 32) String language,
            Boolean force
    ) {
    }

    public record CreateSampleDocumentRequest(
            @Size(max = 16) String locale,
            Boolean completeOnboarding
    ) {
    }
}
