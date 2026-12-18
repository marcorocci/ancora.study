package study.ancora.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.net.URI;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import study.ancora.account.GuestGuard;
import study.ancora.account.SessionManager;

/**
 * Applica in modo centralizzato la scadenza rigida 24h delle sandbox ospite su tutte le rotte
 * (indipendentemente dal timeout sliding della sessione) e popola il flag {@code isGuest}
 * negli attributi della richiesta per {@link GuestGuard} (F-67, ADR 0016).
 */
@Component
public class GuestSessionEnforcementFilter extends OncePerRequestFilter {

    private final JdbcTemplate jdbcTemplate;
    private final SessionManager sessionManager;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public GuestSessionEnforcementFilter(
            JdbcTemplate jdbcTemplate,
            SessionManager sessionManager,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.sessionManager = sessionManager;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof AncoraPrincipal principal)) {
            filterChain.doFilter(request, response);
            return;
        }

        UUID userId = principal.userId();
        List<UserStateRow> rows = jdbcTemplate.query(
                "SELECT is_guest, guest_expires_at FROM users WHERE id = ?",
                (rs, rowNum) -> {
                    Timestamp exp = rs.getTimestamp("guest_expires_at");
                    return new UserStateRow(
                            rs.getBoolean("is_guest"),
                            exp != null ? exp.toInstant() : null
                    );
                },
                userId
        );

        Instant now = Instant.now(clock);
        boolean userMissing = rows.isEmpty();
        boolean guestExpired = !userMissing
                && rows.getFirst().guest()
                && (rows.getFirst().guestExpiresAt() == null || !rows.getFirst().guestExpiresAt().isAfter(now));

        if (userMissing || guestExpired) {
            if (isPublicPermitAllPath(request.getRequestURI())) {
                HttpSession stale = request.getSession(false);
                if (stale != null) {
                    try {
                        stale.invalidate();
                    } catch (IllegalStateException ignored) {
                        // Sessione già invalidata
                    }
                }
                SecurityContextHolder.clearContext();
                filterChain.doFilter(request, response);
                return;
            }

            sessionManager.clearCurrentSession(request, response);
            String code = guestExpired ? "guest-session-expired" : "unauthorized";
            String title = guestExpired ? "Sessione demo scaduta" : "Autenticazione richiesta";
            String detail = guestExpired
                    ? "La tua sessione demo temporanea è scaduta. Avvia una nuova demo oppure crea un account gratuito."
                    : "Sessione non valida o utente eliminato.";
            writeUnauthorized(response, request.getRequestURI(), code, title, detail);
            return;
        }

        request.setAttribute(GuestGuard.ATTR_USER_ID, userId);
        request.setAttribute(GuestGuard.ATTR_IS_GUEST, rows.getFirst().guest());
        filterChain.doFilter(request, response);
    }

    private void writeUnauthorized(
            HttpServletResponse response,
            String uri,
            String code,
            String title,
            String detail
    ) throws IOException {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, detail);
        problem.setTitle(title);
        problem.setType(URI.create("https://ancora.study/problems/" + code));
        problem.setInstance(URI.create(uri));
        problem.setProperty("code", code);

        response.setStatus(HttpStatus.UNAUTHORIZED.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        objectMapper.writeValue(response.getOutputStream(), problem);
    }

    static boolean isPublicPermitAllPath(String uri) {
        if (uri == null) {
            return false;
        }
        return uri.equals("/actuator/health")
                || uri.startsWith("/actuator/health/")
                || uri.equals("/api/v1/system/status")
                || uri.equals("/api/v1/openapi")
                || uri.startsWith("/api/v1/openapi/")
                || uri.equals("/swagger-ui.html")
                || uri.startsWith("/swagger-ui/")
                || uri.equals("/api/v1/auth/csrf")
                || uri.equals("/api/v1/auth/guest")
                || uri.equals("/api/v1/auth/register")
                || uri.equals("/api/v1/auth/verify")
                || uri.equals("/api/v1/auth/login")
                || uri.equals("/api/v1/auth/logout")
                || uri.equals("/api/v1/auth/password/forgot")
                || uri.equals("/api/v1/auth/password/reset")
                || uri.equals("/api/v1/auth/google")
                || uri.equals("/api/v1/auth/google/callback")
                || uri.equals("/api/v1/auth/google/pending")
                || uri.equals("/api/v1/auth/google/complete")
                || uri.equals("/api/v1/auth/github")
                || uri.equals("/api/v1/auth/github/callback")
                || uri.equals("/api/v1/auth/github/pending")
                || uri.equals("/api/v1/auth/github/complete")
                || uri.equals("/api/v1/reminders/unsubscribe")
                || uri.equals("/api/v1/billing/webhooks/paddle")
                || uri.equals("/api/v1/billing/public-config");
    }

    private record UserStateRow(boolean guest, Instant guestExpiresAt) {
    }
}
