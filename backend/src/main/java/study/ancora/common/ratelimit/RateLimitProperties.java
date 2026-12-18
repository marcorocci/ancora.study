package study.ancora.common.ratelimit;

import jakarta.validation.constraints.Positive;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.ratelimit")
public record RateLimitProperties(
        @Positive int loginCapacity,
        Duration loginWindow,
        @Positive int registerCapacity,
        Duration registerWindow,
        @Positive int forgotCapacity,
        Duration forgotWindow,
        @Positive int uploadCapacity,
        Duration uploadWindow,
        @Positive int aiCapacity,
        Duration aiWindow,
        @DefaultValue("20") @Positive int billingCapacity,
        @DefaultValue("1m") Duration billingWindow,
        @DefaultValue("120") @Positive int webhookCapacity,
        @DefaultValue("1m") Duration webhookWindow,
        @DefaultValue("5") @Positive int guestCapacity,
        @DefaultValue("1h") Duration guestWindow
) {
}
