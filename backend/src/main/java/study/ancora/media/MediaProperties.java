package study.ancora.media;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.math.BigDecimal;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.media")
public record MediaProperties(
        @NotBlank String youtubeApiBaseUrl,
        String youtubeApiKey,
        @NotBlank String youtubeOembedUrl,
        @NotBlank String youtubeRedirectUri,
        @NotBlank String googleRevokeUrl,
        @NotBlank String transcribeModel,
        @Positive BigDecimal transcribeCostPerMinuteUsd,
        @Positive int transcribeChunkSeconds,
        @Positive int maxParallelFfmpeg,
        boolean allowLocalMediaUrls
) {
}
