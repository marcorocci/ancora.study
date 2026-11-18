package study.ancora.account;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.stereotype.Component;
import study.ancora.common.crypto.SecurityProperties;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.security.AncoraPrincipal;

/**
 * Gestisce la creazione, la rotazione (session fixation) e la revoca delle sessioni
 * su PostgreSQL (Spring Session JDBC, F-02, NF-03).
 */
@Component
public class SessionManager {

    private final SecurityContextRepository securityContextRepository;
    private final JdbcTemplate jdbcTemplate;
    private final SecurityProperties securityProperties;

    public SessionManager(
            SecurityContextRepository securityContextRepository,
            JdbcTemplate jdbcTemplate,
            SecurityProperties securityProperties
    ) {
        this.securityContextRepository = securityContextRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.securityProperties = securityProperties;
    }

    public void establishSession(
            UserEntity user,
            HttpServletRequest request,
            HttpServletResponse response
    ) {
        HttpSession existing = request.getSession(false);
        if (existing != null) {
            request.changeSessionId();
        } else {
            request.getSession(true);
        }

        AncoraPrincipal principal = new AncoraPrincipal(
                user.getId(),
                user.getEmail(),
                user.getRole(),
                "active".equalsIgnoreCase(user.getStatus())
        );

        UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                principal,
                null,
                principal.getAuthorities()
        );

        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(auth);
        SecurityContextHolder.setContext(context);
        securityContextRepository.saveContext(context, request, response);
    }

    public void clearCurrentSession(HttpServletRequest request, HttpServletResponse response) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
        SecurityContextHolder.clearContext();

        ResponseCookie clearCookie = ResponseCookie.from("ANCORA_SESSION", "")
                .httpOnly(true)
                .secure(securityProperties.cookieSecure())
                .sameSite("Lax")
                .path("/")
                .maxAge(0)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, clearCookie.toString());
    }

    public List<AuthDtos.SessionInfoResponse> listUserSessions(UUID userId, String currentSessionId) {
        return jdbcTemplate.query(
                """
                SELECT SESSION_ID, CREATION_TIME, LAST_ACCESS_TIME, EXPIRY_TIME
                FROM SPRING_SESSION
                WHERE PRINCIPAL_NAME = ?
                ORDER BY LAST_ACCESS_TIME DESC
                """,
                (rs, rowNum) -> {
                    String sid = rs.getString("SESSION_ID").trim();
                    return new AuthDtos.SessionInfoResponse(
                            sid,
                            Instant.ofEpochMilli(rs.getLong("CREATION_TIME")),
                            Instant.ofEpochMilli(rs.getLong("LAST_ACCESS_TIME")),
                            Instant.ofEpochMilli(rs.getLong("EXPIRY_TIME")),
                            sid.equals(currentSessionId)
                    );
                },
                userId.toString()
        );
    }

    public void revokeUserSession(UUID userId, String sessionId) {
        int deleted = jdbcTemplate.update(
                "DELETE FROM SPRING_SESSION WHERE SESSION_ID = ? AND PRINCIPAL_NAME = ?",
                sessionId,
                userId.toString()
        );
        if (deleted == 0) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "session-not-found",
                    "Sessione non trovata",
                    "La sessione indicata non esiste."
            );
        }
    }

    public void deleteAllUserSessions(UUID userId) {
        jdbcTemplate.update(
                "DELETE FROM SPRING_SESSION WHERE PRINCIPAL_NAME = ?",
                userId.toString()
        );
    }
}
