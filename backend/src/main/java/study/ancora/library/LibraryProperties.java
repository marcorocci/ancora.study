package study.ancora.library;

import jakarta.validation.constraints.Positive;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.library")
public record LibraryProperties(
        @Positive long maxDocumentBytes,
        @Positive long maxMediaBytes,
        @Positive int maxMediaDurationSeconds,
        @Positive int multipartChunkBytes,
        Duration signedUrlTtl,
        Duration uploadUrlTtl,
        Duration processTimeout,
        @Positive long workerPollDelayMs,
        Boolean ocrAutoEnqueue,
        Integer ocrAutoMaxPages,
        Integer ocrMaxPages,
        Integer maxParallelOcr,
        Integer ocrJobsPerProcess,
        Integer maxQueuedOcrPerUser,
        Duration ocrTimeout
) {
    @ConstructorBinding
    public LibraryProperties {
        if (ocrAutoEnqueue == null) {
            ocrAutoEnqueue = Boolean.FALSE;
        }
        if (ocrAutoMaxPages == null || ocrAutoMaxPages < 1) {
            ocrAutoMaxPages = 80;
        }
        if (ocrMaxPages == null || ocrMaxPages < 1) {
            ocrMaxPages = 600;
        }
        if (maxParallelOcr == null || maxParallelOcr < 1) {
            maxParallelOcr = 1;
        }
        if (ocrJobsPerProcess == null || ocrJobsPerProcess < 1) {
            ocrJobsPerProcess = 1;
        }
        if (maxQueuedOcrPerUser == null || maxQueuedOcrPerUser < 1) {
            maxQueuedOcrPerUser = 3;
        }
        if (ocrTimeout == null || ocrTimeout.isZero() || ocrTimeout.isNegative()) {
            ocrTimeout = Duration.ofMinutes(20);
        }
    }

    public LibraryProperties(
            long maxDocumentBytes,
            long maxMediaBytes,
            int maxMediaDurationSeconds,
            int multipartChunkBytes,
            Duration signedUrlTtl,
            Duration uploadUrlTtl,
            Duration processTimeout,
            long workerPollDelayMs
    ) {
        this(
                maxDocumentBytes,
                maxMediaBytes,
                maxMediaDurationSeconds,
                multipartChunkBytes,
                signedUrlTtl,
                uploadUrlTtl,
                processTimeout,
                workerPollDelayMs,
                Boolean.FALSE,
                80,
                600,
                1,
                1,
                3,
                Duration.ofMinutes(20)
        );
    }

    public boolean isOcrAutoEnqueueEnabled() {
        return Boolean.TRUE.equals(ocrAutoEnqueue);
    }
}
