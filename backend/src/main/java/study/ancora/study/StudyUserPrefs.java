package study.ancora.study;

import java.math.BigDecimal;
import java.time.ZoneId;
import java.util.UUID;
import org.springframework.stereotype.Component;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;

/**
 * Preferenze di studio condivise tra ripasso FSRS (F-52, F-55) e Modalità Esame (F-160..F-164):
 * ritenzione desiderata e fuso orario locale dell'utente con fallback sicuri.
 */
@Component
public class StudyUserPrefs {

    public static final BigDecimal DEFAULT_RETENTION = new BigDecimal("0.900");
    public static final String DEFAULT_TIMEZONE = "Europe/Rome";

    private final UserSettingsRepository settingsRepository;

    public StudyUserPrefs(UserSettingsRepository settingsRepository) {
        this.settingsRepository = settingsRepository;
    }

    public BigDecimal resolveDesiredRetention(UUID userId) {
        return settingsRepository.findById(userId)
                .map(UserSettingsEntity::getDesiredRetention)
                .orElse(DEFAULT_RETENTION);
    }

    public ZoneId resolveUserZone(UUID userId) {
        String rawZone = settingsRepository.findById(userId)
                .map(UserSettingsEntity::getTimezone)
                .orElse(DEFAULT_TIMEZONE);
        if (rawZone == null || rawZone.isBlank()) {
            return ZoneId.of(DEFAULT_TIMEZONE);
        }
        try {
            return ZoneId.of(rawZone.trim());
        } catch (Exception ex) {
            return ZoneId.of(DEFAULT_TIMEZONE);
        }
    }
}
