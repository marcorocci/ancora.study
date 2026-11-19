package study.ancora.study;

import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "ancora.study")
public record StudyProperties(
        String vapidPublicKey,
        String vapidPrivateKey,
        @NotBlank String vapidSubject,
        boolean allowHttpPushEndpoints,
        @NotBlank String reminderCron
) {
}
