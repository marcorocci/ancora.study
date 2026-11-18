package study.ancora.account;

import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.google")
public record GoogleOAuthProperties(
        String clientId,
        String clientSecret,
        @NotBlank String authUrl,
        @NotBlank String tokenUrl,
        @NotBlank String userinfoUrl,
        @NotBlank String redirectUri
) {
    public boolean isConfigured() {
        return clientId != null && !clientId.isBlank()
                && clientSecret != null && !clientSecret.isBlank();
    }
}
