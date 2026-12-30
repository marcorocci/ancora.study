package study.ancora.common.ratelimit;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Filtro HTTP per applicare i limiti di frequenza sugli endpoint sensibili di autenticazione (NF-07).
 */
@Component
public class AuthRateLimitFilter extends OncePerRequestFilter {

    private final RateLimitService rateLimitService;
    private final ObjectMapper objectMapper;

    public AuthRateLimitFilter(RateLimitService rateLimitService, ObjectMapper objectMapper) {
        this.rateLimitService = rateLimitService;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        if (HttpMethod.POST.matches(request.getMethod()) || HttpMethod.PUT.matches(request.getMethod())) {
            String uri = request.getRequestURI();
            String clientIp = extractClientIp(request);
            RateLimitService.RateLimitDecision decision = resolveDecision(request.getMethod(), uri, clientIp);

            if (!decision.allowed()) {
                ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                        HttpStatus.TOO_MANY_REQUESTS,
                        "Troppi tentativi ravvicinati. Attendi qualche istante prima di riprovare."
                );
                problem.setTitle("Troppe richieste");
                problem.setType(URI.create("https://ancora.study/problems/rate-limit-exceeded"));
                problem.setInstance(URI.create(uri));
                problem.setProperty("code", "rate-limit-exceeded");

                response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
                response.setHeader("Retry-After", String.valueOf(decision.retryAfterSeconds()));
                response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
                objectMapper.writeValue(response.getOutputStream(), problem);
                return;
            }
        }
        filterChain.doFilter(request, response);
    }

    private RateLimitService.RateLimitDecision resolveDecision(String method, String uri, String clientIp) {
        if (HttpMethod.PUT.matches(method) && uri.startsWith("/api/v1/ai/keys/")) {
            return rateLimitService.checkAi(clientIp);
        }
        if (HttpMethod.POST.matches(method)) {
            if (uri.startsWith("/api/v1/media/") && (uri.endsWith("/transcribe") || uri.endsWith("/chapters/suggest"))) {
                return rateLimitService.checkAi(clientIp);
            }
            if (uri.startsWith("/api/v1/media/") && uri.endsWith("/transcript/youtube")) {
                return rateLimitService.checkUpload(clientIp);
            }
            if (uri.startsWith("/api/v1/documents/") && uri.endsWith("/ocr")) {
                return rateLimitService.checkUpload(clientIp);
            }
            if ((uri.startsWith("/api/v1/documents/") || uri.startsWith("/api/v1/projects/"))
                    && uri.endsWith("/studio/generate")) {
                return rateLimitService.checkAi(clientIp);
            }
            return switch (uri) {
                case "/api/v1/auth/login" -> rateLimitService.checkLogin(clientIp);
                case "/api/v1/auth/guest" -> rateLimitService.checkGuest(clientIp);
                case "/api/v1/auth/register",
                        "/api/v1/auth/google/complete",
                        "/api/v1/auth/github/complete" -> rateLimitService.checkRegister(clientIp);
                case "/api/v1/auth/password/forgot",
                        "/api/v1/auth/verify/resend" -> rateLimitService.checkForgotPassword(clientIp);
                case "/api/v1/uploads",
                        "/api/v1/documents/sample",
                        "/api/v1/media/youtube",
                        "/api/v1/media/youtube/playlist/preview",
                        "/api/v1/media/youtube/playlist/import",
                        "/api/v1/media/url",
                        "/api/v1/feedback" ->
                        rateLimitService.checkUpload(clientIp);
                case "/api/v1/ai/actions", "/api/v1/ai/cards/suggest", "/api/v1/translate" ->
                        rateLimitService.checkAi(clientIp);
                case "/api/v1/billing/checkout", "/api/v1/billing/portal", "/api/v1/billing/mock/complete" ->
                        rateLimitService.checkBilling(clientIp);
                case "/api/v1/billing/webhooks/paddle" -> rateLimitService.checkWebhook(clientIp);
                default -> new RateLimitService.RateLimitDecision(true, 0L);
            };
        }
        return new RateLimitService.RateLimitDecision(true, 0L);
    }

    private static String extractClientIp(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            int commaIdx = forwarded.indexOf(',');
            return (commaIdx > 0 ? forwarded.substring(0, commaIdx) : forwarded).trim();
        }
        return request.getRemoteAddr() != null ? request.getRemoteAddr() : "unknown";
    }
}
