package study.ancora.ai;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.ai")
public record AiProperties(
        @NotBlank String openrouterBaseUrl,
        @NotBlank String openaiBaseUrl,
        @NotBlank String anthropicBaseUrl,
        @NotBlank String libretranslateBaseUrl,
        @NotBlank String openrouterSmallModel,
        @NotBlank String openaiSmallModel,
        @NotBlank String anthropicSmallModel,
        @Positive int maxSelectionContextWords,
        @Positive int chapterChunkWords,
        Duration requestTimeout,
        Duration translateTimeout
) {
}
