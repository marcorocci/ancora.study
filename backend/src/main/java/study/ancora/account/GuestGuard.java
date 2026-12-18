package study.ancora.account;

import jakarta.servlet.http.HttpServletRequest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.security.AncoraPrincipal;

/**
 * Guardia centralizzata per bloccare azioni esterne/sensibili nella sandbox ospite (F-67, ADR 0016).
 * Riusa gli attributi valorizzati da {@code GuestSessionEnforcementFilter} per evitare query duplicate
 * durante le richieste HTTP, con ripiego PK lookup su {@code users} per chiamate dirette di servizio/test.
 */
@Component
public class GuestGuard {

    public static final String ATTR_USER_ID = "ancora.guestGuard.userId";
    public static final String ATTR_IS_GUEST = "ancora.guestGuard.isGuest";

    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public GuestGuard(JdbcTemplate jdbcTemplate, Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    public boolean isGuest(UUID userId) {
        if (userId == null) {
            return false;
        }
        Boolean cached = readCachedFlag(userId);
        if (cached != null) {
            return cached;
        }
        List<Boolean> rows = jdbcTemplate.query(
                "SELECT is_guest FROM users WHERE id = ?",
                (rs, rowNum) -> rs.getBoolean("is_guest"),
                userId
        );
        return !rows.isEmpty() && Boolean.TRUE.equals(rows.getFirst());
    }

    public void requireNonGuest(UUID userId) {
        if (isGuest(userId)) {
            throw guestActionNotAllowed();
        }
    }

    public void requireNonGuest(UserEntity user) {
        if (user != null && user.isGuest()) {
            throw guestActionNotAllowed();
        }
    }

    public Optional<UUID> currentGuestPrincipalId() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof AncoraPrincipal principal)) {
            return Optional.empty();
        }
        return isGuest(principal.userId()) ? Optional.of(principal.userId()) : Optional.empty();
    }

    /**
     * Marca immediatamente scaduta una sessione ospite (su logout o transizione verso login/register/OAuth)
     * liberando subito lo slot del cap {@code max-active} prima dello sweep orario del worker.
     */
    public void expireGuestNow(UUID guestUserId) {
        if (guestUserId == null) {
            return;
        }
        Instant now = Instant.now(clock);
        jdbcTemplate.update(
                """
                UPDATE users
                SET guest_expires_at = LEAST(guest_expires_at, ?),
                    updated_at = ?
                WHERE id = ?
                  AND is_guest = TRUE
                """,
                Timestamp.from(now),
                Timestamp.from(now),
                guestUserId
        );
    }

    public void expireCurrentGuestIfPresent() {
        currentGuestPrincipalId().ifPresent(this::expireGuestNow);
    }

    public static ApiProblemException guestActionNotAllowed() {
        return new ApiProblemException(
                HttpStatus.FORBIDDEN,
                "guest-action-not-allowed",
                "Disponibile con un account gratuito",
                "Nella modalità demo temporanea questa operazione è disattivata. Crea un account gratuito per continuare."
        );
    }

    private static Boolean readCachedFlag(UUID userId) {
        RequestAttributes attrs = RequestContextHolder.getRequestAttributes();
        if (!(attrs instanceof ServletRequestAttributes servletAttrs)) {
            return null;
        }
        HttpServletRequest req = servletAttrs.getRequest();
        Object cachedId = req.getAttribute(ATTR_USER_ID);
        Object cachedGuest = req.getAttribute(ATTR_IS_GUEST);
        if (userId.equals(cachedId) && cachedGuest instanceof Boolean flag) {
            return flag;
        }
        return null;
    }
}
