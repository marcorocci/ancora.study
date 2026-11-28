package study.ancora.annotations;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import study.ancora.library.LibraryDtos;
import study.ancora.study.StudyDtos;

public final class AnnotationDtos {

    private AnnotationDtos() {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record HighlightResponse(
            UUID id,
            UUID documentId,
            String color,
            Map<String, Object> locator,
            String quote,
            String note,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt
    ) {
    }

    public record CreateHighlightRequest(
            UUID id,
            @NotNull UUID documentId,
            @NotBlank @Size(max = 16) String color,
            @NotEmpty Map<String, Object> locator,
            @NotBlank @Size(max = 10000) String quote,
            @Size(max = 20000) String note,
            Instant clientUpdatedAt
    ) {
    }

    public record PatchHighlightRequest(
            @Size(max = 16) String color,
            @Size(max = 20000) String note,
            Boolean clearNote,
            Map<String, Object> locator,
            Instant clientUpdatedAt
    ) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record NoteResponse(
            UUID id,
            UUID documentId,
            UUID projectId,
            String body,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt
    ) {
        public NoteResponse(
                UUID id,
                UUID documentId,
                String body,
                Instant createdAt,
                Instant updatedAt,
                Instant deletedAt
        ) {
            this(id, documentId, null, body, createdAt, updatedAt, deletedAt);
        }
    }

    public record CreateNoteRequest(
            UUID id,
            @NotNull UUID documentId,
            @NotBlank @Size(max = 20000) String body,
            Instant clientUpdatedAt
    ) {
    }

    public record PatchNoteRequest(
            @NotBlank @Size(max = 20000) String body,
            Instant clientUpdatedAt
    ) {
    }

    public record SyncDeltaResponse(
            Instant serverTime,
            boolean hasMore,
            @JsonInclude(JsonInclude.Include.NON_NULL) String nextCursor,
            List<HighlightResponse> highlights,
            List<NoteResponse> notes,
            List<LibraryDtos.ReadingPositionResponse> positions,
            List<StudyDtos.CardResponse> cards
    ) {
        public SyncDeltaResponse(
                Instant serverTime,
                boolean hasMore,
                List<HighlightResponse> highlights,
                List<NoteResponse> notes,
                List<LibraryDtos.ReadingPositionResponse> positions,
                List<StudyDtos.CardResponse> cards
        ) {
            this(serverTime, hasMore, null, highlights, notes, positions, cards);
        }
    }

    public record SyncOperation(
            @NotBlank @Size(max = 100) String opId,
            @NotBlank @Size(max = 24) String entity,
            @NotBlank @Size(max = 24) String action,
            UUID entityId,
            UUID documentId,
            Map<String, Object> payload,
            Instant clientUpdatedAt
    ) {
    }

    public record SyncPushRequest(
            @NotNull @Size(max = 500) @Valid List<SyncOperation> operations
    ) {
    }

    public record SyncPushResponse(
            Instant serverTime,
            List<String> appliedOpIds,
            List<HighlightResponse> highlights,
            List<NoteResponse> notes,
            List<LibraryDtos.ReadingPositionResponse> positions,
            List<StudyDtos.CardResponse> cards
    ) {
    }

    public record DocumentSearchHit(
            UUID id,
            String title,
            String author,
            String renderKind,
            String originalFormat,
            String snippet
    ) {
    }

    public record HighlightSearchHit(
            UUID id,
            UUID documentId,
            String documentTitle,
            String color,
            String quote,
            String note,
            Map<String, Object> locator
    ) {
    }

    public record NoteSearchHit(
            UUID id,
            UUID documentId,
            String documentTitle,
            String body,
            Instant createdAt
    ) {
    }

    public record TranscriptSearchHit(
            UUID id,
            UUID documentId,
            String documentTitle,
            long startMs,
            long endMs,
            String text
    ) {
    }

    public record GlobalSearchResponse(
            String query,
            int totalCount,
            List<DocumentSearchHit> documents,
            List<HighlightSearchHit> highlights,
            List<NoteSearchHit> notes,
            List<TranscriptSearchHit> transcripts
    ) {
    }
}
