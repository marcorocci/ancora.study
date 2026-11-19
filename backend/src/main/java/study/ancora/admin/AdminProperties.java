package study.ancora.admin;

import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.admin")
public record AdminProperties(
        String alertEmail,
        @Min(1024) long maxScreenshotBytes
) {
}
