package study.ancora.system;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.app")
public record AppProperties(
        @NotBlank String version,
        @NotBlank String environment,
        @NotBlank String publicUrl,
        @NotBlank String filesUrl,
        @NotEmpty List<String> supportedLocales
) {
}
