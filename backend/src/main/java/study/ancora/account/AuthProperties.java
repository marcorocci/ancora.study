package study.ancora.account;

import jakarta.validation.constraints.Positive;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.auth")
public record AuthProperties(
        Duration verifyTokenTtl,
        Duration resetTokenTtl,
        @Positive int inactivityWarnDays,
        @Positive int inactivityPurgeDays,
        String inactivityCron
) {
}
