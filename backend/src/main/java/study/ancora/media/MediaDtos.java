package study.ancora.media;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import study.ancora.library.LibraryDtos;
import study.ancora.projects.ProjectDtos;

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

    public record PreviewYouTubePlaylistRequest(
            @NotBlank @Size(max = 2048) String url
    ) {
        @Override
        public String toString() {
            return "PreviewYouTubePlaylistRequest[url=[REDACTED]]";
        }
    }

    public record PlaylistPreviewItemDto(
            int position,
            String videoId,
            String title,
            String channelTitle,
            Long durationMs,
            boolean alreadyInLibrary,
            UUID existingDocumentId
    ) {
    }

    public record YouTubePlaylistPreviewResponse(
            String playlistId,
            String title,
            String description,
            String channelTitle,
            String privacyStatus,
            int totalReportedItems,
            int availableCount,
            int alreadyInLibraryCount,
            int skippedUnavailableCount,
            boolean truncated,
            int maxImportItems,
            int confirmThreshold,
            Long totalDurationMs,
            List<PlaylistPreviewItemDto> items
    ) {
    }

    public record ImportYouTubePlaylistRequest(
            @NotBlank @Size(max = 2048) String url,
            @NotEmpty @Size(max = 100) List<@NotBlank @Size(max = 32) String> selectedVideoIds,
            Boolean confirmLargeImport,
            Boolean createProject,
            UUID targetProjectId,
            @Size(max = 200) String projectTitle,
            @Size(max = 600) String projectDescription,
            @Size(max = 16) String projectColor,
            Boolean groupInProject,
            @Size(max = 80) String autoTagName
    ) {
        @Override
        public String toString() {
            return "ImportYouTubePlaylistRequest[url=[REDACTED], selectedCount="
                    + (selectedVideoIds != null ? selectedVideoIds.size() : 0)
                    + ", createProject=" + createProject
                    + ", targetProjectId=" + targetProjectId
                    + ", groupInProject=" + groupInProject
                    + ", projectTitle=[REDACTED], projectDescription=[REDACTED], autoTagName=[REDACTED]]";
        }
    }

    public record YouTubePlaylistImportResponse(
            String playlistId,
            ProjectDtos.ProjectResponse project,
            List<LibraryDtos.DocumentResponse> documents,
            int createdCount,
            int reusedCount,
            int skippedUnavailableCount,
            LibraryDtos.TagSummary appliedTag,
            int captionsImportedCount,
            int captionsPendingOwnCount
    ) {
        public YouTubePlaylistImportResponse(
                String playlistId,
                ProjectDtos.ProjectResponse project,
                List<LibraryDtos.DocumentResponse> documents,
                int createdCount,
                int reusedCount,
                int skippedUnavailableCount,
                LibraryDtos.TagSummary appliedTag
        ) {
            this(playlistId, project, documents, createdCount, reusedCount, skippedUnavailableCount, appliedTag, 0, 0);
        }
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

    public record TranscriptSearchResponse(
            UUID documentId,
            String query,
            List<TranscriptSegmentDto> hits
    ) {
        @Override
        public String toString() {
            return "TranscriptSearchResponse[documentId=" + documentId
                    + ", query=[REDACTED], hits=" + (hits != null ? hits.size() : 0) + "]";
        }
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
