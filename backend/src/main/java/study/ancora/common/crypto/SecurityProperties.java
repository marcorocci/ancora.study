package study.ancora.common.crypto;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "ancora.security")
public record SecurityProperties(
        String masterKey,
        boolean cookieSecure
) {
}
