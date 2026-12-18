package study.ancora.account;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalTime;
import java.util.Map;
import java.util.UUID;

public final class AccountDtos {

    private AccountDtos() {
    }

    public record MeResponse(
            UUID id,
            String email,
            String displayName,
            boolean emailVerified,
            String locale,
            String role,
            String plan,
            long storageUsedBytes,
            long storageQuotaBytes,
            long videoUsedBytes,
            long videoQuotaBytes,
            boolean onboardingCompleted,
            boolean googleLinked,
            boolean githubLinked,
            boolean youtubeLinked,
            String youtubeChannelTitle,
            boolean transcriptionConsentGranted,
            Instant createdAt,
            String planTier,
            Instant planExpiresAt,
            boolean proAiAvailable,
            boolean isGuest,
            Instant guestExpiresAt
    ) {
    }

    public record UserSettingsResponse(
            String locale,
            Map<String, Object> readerPrefs,
            String defaultProvider,
            String defaultModel,
            BigDecimal desiredRetention,
            String aiResponseLanguage,
            String translateTo,
            String timezone,
            LocalTime reminderTime,
            boolean reminderPush,
            boolean reminderEmail,
            String aiBillingMode,
            String proDefaultModel
    ) {
    }

    public record UpdateSettingsRequest(
            @Size(max = 16) String locale,
            Map<String, Object> readerPrefs,
            @Size(max = 32) String defaultProvider,
            @Size(max = 128) String defaultModel,
            @DecimalMin("0.70") @DecimalMax("0.99") BigDecimal desiredRetention,
            @Size(max = 16) String aiResponseLanguage,
            @Size(max = 16) String translateTo,
            @Size(max = 64) String timezone,
            LocalTime reminderTime,
            Boolean reminderPush,
            Boolean reminderEmail,
            @Size(max = 16) String aiBillingMode,
            @Size(max = 128) String proDefaultModel
    ) {
        public UpdateSettingsRequest(
                String locale,
                Map<String, Object> readerPrefs,
                String defaultProvider,
                String defaultModel,
                BigDecimal desiredRetention,
                String aiResponseLanguage,
                String translateTo,
                String timezone,
                LocalTime reminderTime,
                Boolean reminderPush,
                Boolean reminderEmail
        ) {
            this(locale, readerPrefs, defaultProvider, defaultModel, desiredRetention, aiResponseLanguage,
                    translateTo, timezone, reminderTime, reminderPush, reminderEmail, null, null);
        }
    }
}
