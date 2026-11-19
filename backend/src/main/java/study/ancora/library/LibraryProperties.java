package study.ancora.library;

import jakarta.validation.constraints.Positive;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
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
        @Positive long workerPollDelayMs
) {
}
