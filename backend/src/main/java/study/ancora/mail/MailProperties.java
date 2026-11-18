package study.ancora.mail;

import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.mail")
public record MailProperties(
        @NotBlank String provider,
        @NotBlank String from,
        @NotBlank String mailgunBaseUrl,
        @NotBlank String mailgunDomain,
        String mailgunApiKey
) {
}
