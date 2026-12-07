package study.ancora.media;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.math.BigDecimal;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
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
        boolean allowLocalMediaUrls,
        @Positive int youtubePlaylistMaxScanItems,
        @Positive int youtubePlaylistMaxImportItems,
        @Positive int youtubePlaylistConfirmThreshold,
        @Positive int youtubePlaylistAutoCaptionsMax
) {
    @ConstructorBinding
    public MediaProperties {
    }

    public MediaProperties(
            String youtubeApiBaseUrl,
            String youtubeApiKey,
            String youtubeOembedUrl,
            String youtubeRedirectUri,
            String googleRevokeUrl,
            String transcribeModel,
            BigDecimal transcribeCostPerMinuteUsd,
            int transcribeChunkSeconds,
            int maxParallelFfmpeg,
            boolean allowLocalMediaUrls
    ) {
        this(
                youtubeApiBaseUrl,
                youtubeApiKey,
                youtubeOembedUrl,
                youtubeRedirectUri,
                googleRevokeUrl,
                transcribeModel,
                transcribeCostPerMinuteUsd,
                transcribeChunkSeconds,
                maxParallelFfmpeg,
                allowLocalMediaUrls,
                250,
                100,
                15,
                5
        );
    }
}
