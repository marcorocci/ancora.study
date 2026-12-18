package study.ancora.account;

import jakarta.validation.constraints.Positive;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * Configurazione della sandbox ospite effimera 1-clic (F-67, ADR 0016).
 */
@Validated
@ConfigurationProperties(prefix = "ancora.guest")
public record GuestSandboxProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("24") @Positive int ttlHours,
        @DefaultValue("500") @Positive int maxActive,
        @DefaultValue("0 37 * * * *") String cleanupCron
) {

    public int ttlSeconds() {
        return Math.multiplyExact(ttlHours, 3600);
    }
}
