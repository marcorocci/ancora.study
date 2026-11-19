package study.ancora.library;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class UploadDtos {

    private UploadDtos() {
    }

    public record InitiateUploadRequest(
            @NotBlank @Size(max = 500) String filename,
            @Positive long sizeBytes,
            @Size(max = 128) String contentType,
            @Size(max = 128) String clientFingerprint,
            Integer durationSeconds
    ) {
        public InitiateUploadRequest(
                String filename,
                long sizeBytes,
                String contentType,
                String clientFingerprint
        ) {
            this(filename, sizeBytes, contentType, clientFingerprint, null);
        }
    }

    public record PresignedPartUrl(
            int partNumber,
            String url
    ) {
    }

    public record CompletedPartInfo(
            @Positive int partNumber,
            @NotBlank @Size(max = 128) String etag
    ) {
    }

    public record InitiateUploadResponse(
            UUID uploadId,
            int partSizeBytes,
            int totalParts,
            boolean resumed,
            List<CompletedPartInfo> completedParts,
            List<PresignedPartUrl> remainingParts,
            Instant expiresAt
    ) {
    }

    public record CompleteUploadRequest(
            @NotEmpty @Valid List<CompletedPartInfo> parts,
            @Size(max = 200) String subtitleFilename,
            @Size(max = 2_000_000) String subtitleContent
    ) {
        public CompleteUploadRequest(List<CompletedPartInfo> parts) {
            this(parts, null, null);
        }
    }
}
