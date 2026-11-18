package study.ancora.library;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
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
            String status,
            String error,
            List<TagSummary> tags,
            Instant lastOpenedAt,
            Instant createdAt
    ) {
        public static DocumentResponse fromEntity(DocumentEntity doc, List<TagSummary> tags) {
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
                    0.0,
                    doc.getStatus(),
                    doc.getError(),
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
}
