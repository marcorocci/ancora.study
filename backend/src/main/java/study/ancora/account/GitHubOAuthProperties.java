package study.ancora.account;

import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.github")
public record GitHubOAuthProperties(
        String clientId,
        String clientSecret,
        @NotBlank String authUrl,
        @NotBlank String tokenUrl,
        @NotBlank String apiBaseUrl,
        @NotBlank String redirectUri
) {
    public boolean isConfigured() {
        return clientId != null && !clientId.isBlank()
                && clientSecret != null && !clientSecret.isBlank();
    }

    @Override
    public String toString() {
        return "GitHubOAuthProperties[clientId=" + (clientId != null && !clientId.isBlank() ? "[SET]" : "[EMPTY]")
                + ", clientSecret=[REDACTED], redirectUri=" + redirectUri + "]";
    }
}
