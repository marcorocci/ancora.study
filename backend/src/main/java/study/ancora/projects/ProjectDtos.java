package study.ancora.projects;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import study.ancora.study.StudyDtos;

/**
 * Contratti REST per i Progetti di Studio Multi-Sorgente (ADR 0003, F-110..F-115, F-05, NF-12).
 */
public final class ProjectDtos {

    private ProjectDtos() {
    }

    public record ProjectSourceDto(
            UUID documentId,
            String title,
            String author,
            String language,
            String originalFormat,
            String renderKind,
            String status,
            Integer pageCount,
            Long durationMs,
            boolean hasCover,
            int position,
            boolean aiEnabled,
            Double readingProgress,
            Instant addedAt,
            String mediaSource,
            String youtubeVideoId,
            String transcriptStatus,
            String transcriptSource,
            boolean groupedInProject
    ) {
        public ProjectSourceDto(
                UUID documentId,
                String title,
                String author,
                String language,
                String originalFormat,
                String renderKind,
                String status,
                Integer pageCount,
                Long durationMs,
                boolean hasCover,
                int position,
                boolean aiEnabled,
                Double readingProgress,
                Instant addedAt
        ) {
            this(
                    documentId,
                    title,
                    author,
                    language,
                    originalFormat,
                    renderKind,
                    status,
                    pageCount,
                    durationMs,
                    hasCover,
                    position,
                    aiEnabled,
                    readingProgress,
                    addedAt,
                    null,
                    null,
                    null,
                    null,
                    false
            );
        }
    }

    public record ProjectResponse(
            UUID id,
            String title,
            String description,
            String color,
            UUID lastActiveDocumentId,
            int sourceCount,
            int aiEnabledCount,
            List<ProjectSourceDto> sources,
            Instant createdAt,
            Instant updatedAt,
            String youtubePlaylistId,
            int groupedSourceCount
    ) {
        public ProjectResponse(
                UUID id,
                String title,
                String description,
                String color,
                UUID lastActiveDocumentId,
                int sourceCount,
                int aiEnabledCount,
                List<ProjectSourceDto> sources,
                Instant createdAt,
                Instant updatedAt
        ) {
            this(
                    id,
                    title,
                    description,
                    color,
                    lastActiveDocumentId,
                    sourceCount,
                    aiEnabledCount,
                    sources,
                    createdAt,
                    updatedAt,
                    null,
                    0
            );
        }
    }

    public record CreateProjectRequest(
            @NotBlank @Size(max = 200) String title,
            @Size(max = 600) String description,
            @Size(max = 16) String color,
            @Size(max = 200) List<UUID> documentIds
    ) {
        @Override
        public String toString() {
            return "CreateProjectRequest[title=[REDACTED], color=" + color
                    + ", sources=" + (documentIds != null ? documentIds.size() : 0) + "]";
        }
    }

    public record PatchProjectRequest(
            @Size(max = 200) String title,
            @Size(max = 600) String description,
            Boolean clearDescription,
            @Size(max = 16) String color,
            UUID lastActiveDocumentId
    ) {
        @Override
        public String toString() {
            return "PatchProjectRequest[color=" + color
                    + ", lastActiveDocumentId=" + lastActiveDocumentId + "]";
        }
    }

    public record UpdateProjectSourcesRequest(
            @NotNull @Size(max = 200) List<UUID> documentIds
    ) {
    }

    public record PatchProjectSourceRequest(
            Boolean aiEnabled,
            Boolean markActive
    ) {
    }

    public record BatchPatchProjectSourcesAiRequest(
            @NotNull Boolean aiEnabled,
            @Size(max = 200) List<UUID> documentIds,
            Boolean exclusive
    ) {
    }

    public record CreateProjectNoteRequest(
            UUID id,
            @NotBlank @Size(max = 20000) String body,
            Instant clientUpdatedAt
    ) {
        @Override
        public String toString() {
            return "CreateProjectNoteRequest[id=" + id + ", body=[REDACTED]]";
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ProjectHighlightDto(
            UUID id,
            UUID documentId,
            String documentTitle,
            String renderKind,
            String color,
            Map<String, Object> locator,
            String quote,
            String note,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ProjectNoteDto(
            UUID id,
            UUID documentId,
            String documentTitle,
            UUID projectId,
            String body,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    public record ProjectNotebookResponse(
            UUID projectId,
            List<ProjectHighlightDto> highlights,
            List<StudyDtos.CardResponse> cards,
            List<ProjectNoteDto> notes
    ) {
    }

    public record ProjectExportDto(
            UUID id,
            String title,
            String description,
            String color,
            List<UUID> sourceDocumentIds,
            List<ProjectNoteDto> projectNotes,
            Instant createdAt,
            Instant updatedAt,
            String youtubePlaylistId,
            List<UUID> groupedDocumentIds
    ) {
        public ProjectExportDto(
                UUID id,
                String title,
                String description,
                String color,
                List<UUID> sourceDocumentIds,
                List<ProjectNoteDto> projectNotes,
                Instant createdAt,
                Instant updatedAt
        ) {
            this(
                    id,
                    title,
                    description,
                    color,
                    sourceDocumentIds,
                    projectNotes,
                    createdAt,
                    updatedAt,
                    null,
                    List.of()
            );
        }
    }
}
