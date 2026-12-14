package study.ancora.account;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.servlet.http.HttpSession;
import java.io.Serial;
import java.io.Serializable;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;
import study.ancora.common.error.ApiProblemException;

/**
 * Accesso con GitHub OAuth App tramite PKCE S256 (scope user:email):
 * accetta solo email primaria verificata non @users.noreply.github.com,
 * unifica account con stessa email verificata, applica consenso età >= 14 anni (F-07, F-09, NF-12)
 * e non memorizza mai il token di accesso GitHub.
 */
@Service
public class GitHubOAuthService {

    public static final String SESSION_OAUTH_FLOW = "ANCORA_GITHUB_OAUTH_FLOW";
    public static final String SESSION_PENDING_GITHUB = "ANCORA_GITHUB_PENDING";
    private static final String OAUTH_SCOPE = "user:email";
    private static final Duration FLOW_TTL = Duration.ofMinutes(15);
    private static final String GITHUB_API_VERSION = "2022-11-28";
    private static final String GITHUB_USER_AGENT = "Ancora-Study";
    private static final String GITHUB_NOREPLY_SUFFIX = "@users.noreply.github.com";

    private final GitHubOAuthProperties properties;
    private final UserRepository userRepository;
    private final OAuthAccountRepository oauthRepository;
    private final SocialAccountLinker socialLinker;
    private final TokenHasher tokenHasher;
    private final RestClient restClient;
    private final Clock clock;

    public GitHubOAuthService(
            GitHubOAuthProperties properties,
            UserRepository userRepository,
            OAuthAccountRepository oauthRepository,
            SocialAccountLinker socialLinker,
            TokenHasher tokenHasher,
            RestClient.Builder restClientBuilder,
            Clock clock
    ) {
        this.properties = properties;
        this.userRepository = userRepository;
        this.oauthRepository = oauthRepository;
        this.socialLinker = socialLinker;
        this.tokenHasher = tokenHasher;
        this.restClient = SocialAccountLinker.buildTimeoutRestClient(restClientBuilder);
        this.clock = clock;
    }

    public String startAuthorization(
            HttpSession session,
            boolean ageConfirmed,
            boolean termsAccepted,
            String locale
    ) {
        if (!properties.isConfigured()) {
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "github-oauth-not-configured",
                    "Accesso con GitHub non disponibile",
                    "L'accesso con GitHub non è configurato su questa istanza."
            );
        }

        String state = tokenHasher.generateRawToken();
        String codeVerifier = tokenHasher.generateRawToken();
        String codeChallenge = SocialAccountLinker.computeS256Challenge(codeVerifier);
        boolean preConfirmed = ageConfirmed && termsAccepted;

        session.setAttribute(
                SESSION_OAUTH_FLOW,
                new GitHubOAuthFlowState(
                        state,
                        codeVerifier,
                        preConfirmed,
                        AuthService.normalizeLocale(locale),
                        Instant.now(clock).plus(FLOW_TTL)
                )
        );

        return UriComponentsBuilder.fromUriString(properties.authUrl())
                .queryParam("client_id", properties.clientId())
                .queryParam("redirect_uri", properties.redirectUri())
                .queryParam("scope", OAUTH_SCOPE)
                .queryParam("state", state)
                .queryParam("code_challenge", codeChallenge)
                .queryParam("code_challenge_method", "S256")
                .build()
                .encode()
                .toUriString();
    }

    public void clearFlowState(HttpSession session) {
        if (session != null) {
            session.removeAttribute(SESSION_OAUTH_FLOW);
        }
    }

    @Transactional
    public CallbackOutcome handleCallback(HttpSession session, String code, String state) {
        Instant now = Instant.now(clock);
        Object rawFlow = session.getAttribute(SESSION_OAUTH_FLOW);
        session.removeAttribute(SESSION_OAUTH_FLOW);

        if (!(rawFlow instanceof GitHubOAuthFlowState flow)
                || state == null
                || !SocialAccountLinker.constantTimeEquals(flow.state(), state)
                || flow.expiresAt().isBefore(now)
                || code == null
                || code.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-oauth-state",
                    "Sessione OAuth non valida",
                    "La richiesta di accesso con GitHub è scaduta o non valida. Riprova."
            );
        }

        GitHubTokenResponse tokenResponse = exchangeCode(code, flow.codeVerifier());
        if (!hasUserEmailScope(tokenResponse.scope())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "github-email-unverified",
                    "Email GitHub non disponibile",
                    "Concedi l'accesso all'indirizzo email su GitHub per continuare."
            );
        }

        GitHubUser profile = fetchUser(tokenResponse.accessToken());
        if (profile == null || profile.id() == null || profile.id() <= 0) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "github-userinfo-error",
                    "Errore risposta GitHub",
                    "Impossibile leggere il profilo restituito da GitHub."
            );
        }

        String subject = String.valueOf(profile.id());
        String normalizedEmail = fetchVerifiedPrimaryEmail(tokenResponse.accessToken());
        String displayName = (profile.name() != null && !profile.name().isBlank())
                ? profile.name().trim()
                : null;

        // 1. Account GitHub già collegato tramite subject numerico immutabile
        OAuthAccountEntity existingOAuth = oauthRepository
                .findByProviderAndSubject("github", subject)
                .orElse(null);

        if (existingOAuth != null) {
            UserEntity user = userRepository.findById(existingOAuth.getUserId())
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.UNAUTHORIZED,
                            "account-not-found",
                            "Account non trovato",
                            "L'account collegato non esiste più."
                    ));
            SocialAccountLinker.ensureActive(user);
            socialLinker.touchActive(user, now);
            return new CallbackOutcome(user, false);
        }

        // 2. Account esistente con la stessa email verificata -> unificazione sicura (F-06, F-09)
        UserEntity existingUser = userRepository.findByEmailIgnoreCase(normalizedEmail).orElse(null);
        if (existingUser != null) {
            socialLinker.linkExistingUserOnVerifiedSocial(existingUser, displayName, now);
            saveGitHubLink(existingUser.getId(), subject, normalizedEmail, now);
            return new CallbackOutcome(existingUser, false);
        }

        // 3. Nuovo utente: verifica F-07 (età >= 14 anni e termini obbligatori prima di creare l'account)
        if (flow.preConfirmedConsent()) {
            UserEntity created = socialLinker.createBaseSocialUser(
                    normalizedEmail,
                    displayName,
                    flow.locale(),
                    now
            );
            saveGitHubLink(created.getId(), subject, normalizedEmail, now);
            return new CallbackOutcome(created, false);
        }

        session.setAttribute(
                SESSION_PENDING_GITHUB,
                new PendingGitHubSignup(
                        subject,
                        normalizedEmail,
                        displayName,
                        flow.locale(),
                        now.plus(FLOW_TTL)
                )
        );
        return new CallbackOutcome(null, true);
    }

    public AuthDtos.PendingGoogleResponse getPendingSignup(HttpSession session) {
        if (session == null) {
            return new AuthDtos.PendingGoogleResponse(false, null, null);
        }
        Object raw = session.getAttribute(SESSION_PENDING_GITHUB);
        if (!(raw instanceof PendingGitHubSignup pending) || pending.expiresAt().isBefore(Instant.now(clock))) {
            session.removeAttribute(SESSION_PENDING_GITHUB);
            return new AuthDtos.PendingGoogleResponse(false, null, null);
        }
        return new AuthDtos.PendingGoogleResponse(true, pending.email(), pending.displayName());
    }

    @Transactional
    public UserEntity completePendingSignup(HttpSession session, AuthDtos.CompleteGoogleRequest request) {
        AuthService.requireConsent(request.ageConfirmed(), request.termsAccepted());
        Instant now = Instant.now(clock);

        Object raw = session != null ? session.getAttribute(SESSION_PENDING_GITHUB) : null;
        if (session != null) {
            session.removeAttribute(SESSION_PENDING_GITHUB);
        }

        if (!(raw instanceof PendingGitHubSignup pending) || pending.expiresAt().isBefore(now)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "no-pending-github-signup",
                    "Sessione GitHub scaduta",
                    "La sessione di registrazione con GitHub è scaduta. Ripeti l'accesso con GitHub."
            );
        }

        String locale = request.locale() != null ? AuthService.normalizeLocale(request.locale()) : pending.locale();

        UserEntity existing = userRepository.findByEmailIgnoreCase(pending.email()).orElse(null);
        if (existing != null) {
            socialLinker.linkExistingUserOnVerifiedSocial(existing, pending.displayName(), now);
            saveGitHubLink(existing.getId(), pending.subject(), pending.email(), now);
            return existing;
        }

        UserEntity user = socialLinker.createBaseSocialUser(pending.email(), pending.displayName(), locale, now);
        saveGitHubLink(user.getId(), pending.subject(), pending.email(), now);
        return user;
    }

    private void saveGitHubLink(UUID userId, String subject, String email, Instant now) {
        // F-09 / NF-12: il token GitHub non viene mai salvato (refresh_token_ciphertext e nonce restano NULL)
        OAuthAccountEntity oauth = new OAuthAccountEntity();
        oauth.setId(UUID.randomUUID());
        oauth.setUserId(userId);
        oauth.setProvider("github");
        oauth.setSubject(subject);
        oauth.setEmail(email);
        oauth.setScopes(OAUTH_SCOPE);
        oauth.setRefreshTokenCiphertext(null);
        oauth.setNonce(null);
        oauth.setCreatedAt(now);
        oauth.setUpdatedAt(now);
        oauthRepository.save(oauth);
    }

    private GitHubTokenResponse exchangeCode(String code, String codeVerifier) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("client_id", properties.clientId());
        form.add("client_secret", properties.clientSecret());
        form.add("code", code);
        form.add("redirect_uri", properties.redirectUri());
        form.add("code_verifier", codeVerifier);

        GitHubTokenResponse tokenResponse = restClient.post()
                .uri(properties.tokenUrl())
                .accept(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.USER_AGENT, GITHUB_USER_AGENT)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form)
                .retrieve()
                .body(GitHubTokenResponse.class);

        // GitHub restituisce HTTP 200 OK anche in caso di errore (es. bad_verification_code)
        if (tokenResponse == null
                || (tokenResponse.error() != null && !tokenResponse.error().isBlank())
                || tokenResponse.accessToken() == null
                || tokenResponse.accessToken().isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "github-token-error",
                    "Errore autenticazione GitHub",
                    "Impossibile completare lo scambio del codice con GitHub."
            );
        }
        return tokenResponse;
    }

    private GitHubUser fetchUser(String accessToken) {
        String base = properties.apiBaseUrl().replaceAll("/+$", "");
        return restClient.get()
                .uri(base + "/user")
                .headers(h -> applyGitHubApiHeaders(h, accessToken))
                .retrieve()
                .body(GitHubUser.class);
    }

    private String fetchVerifiedPrimaryEmail(String accessToken) {
        String base = properties.apiBaseUrl().replaceAll("/+$", "");
        List<GitHubEmail> emails = restClient.get()
                .uri(base + "/user/emails?per_page=100")
                .headers(h -> applyGitHubApiHeaders(h, accessToken))
                .retrieve()
                .body(new ParameterizedTypeReference<>() {
                });

        if (emails == null || emails.isEmpty()) {
            throw unverifiedEmailException();
        }

        return emails.stream()
                .filter(e -> e != null
                        && Boolean.TRUE.equals(e.primary())
                        && Boolean.TRUE.equals(e.verified())
                        && e.email() != null
                        && !e.email().isBlank())
                .map(e -> AuthService.normalizeEmail(e.email()))
                .filter(addr -> !addr.endsWith(GITHUB_NOREPLY_SUFFIX))
                .findFirst()
                .orElseThrow(GitHubOAuthService::unverifiedEmailException);
    }

    private static ApiProblemException unverifiedEmailException() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "github-email-unverified",
                "Email GitHub non verificata",
                "Su GitHub serve un indirizzo email primario verificato (non @users.noreply.github.com)."
        );
    }

    private static void applyGitHubApiHeaders(HttpHeaders headers, String accessToken) {
        headers.setBearerAuth(accessToken);
        headers.set(HttpHeaders.ACCEPT, "application/vnd.github+json");
        headers.set("X-GitHub-Api-Version", GITHUB_API_VERSION);
        headers.set(HttpHeaders.USER_AGENT, GITHUB_USER_AGENT);
    }

    static boolean hasUserEmailScope(String grantedScope) {
        if (grantedScope == null || grantedScope.isBlank()) {
            return false;
        }
        return Arrays.stream(grantedScope.split("[,\\s]+"))
                .map(s -> s.trim().toLowerCase(Locale.ROOT))
                .anyMatch(s -> "user:email".equals(s) || "user".equals(s));
    }

    public record CallbackOutcome(UserEntity user, boolean requiresConsentCompletion) {
    }

    public record GitHubOAuthFlowState(
            String state,
            String codeVerifier,
            boolean preConfirmedConsent,
            String locale,
            Instant expiresAt
    ) implements Serializable {
        @Serial
        private static final long serialVersionUID = 1L;

        @Override
        public String toString() {
            return "GitHubOAuthFlowState[state=[REDACTED], codeVerifier=[REDACTED], expiresAt=" + expiresAt + "]";
        }
    }

    public record PendingGitHubSignup(
            String subject,
            String email,
            String displayName,
            String locale,
            Instant expiresAt
    ) implements Serializable {
        @Serial
        private static final long serialVersionUID = 1L;

        @Override
        public String toString() {
            return "PendingGitHubSignup[subject=" + subject + ", expiresAt=" + expiresAt + "]";
        }
    }

    record GitHubTokenResponse(
            @JsonProperty("access_token") String accessToken,
            @JsonProperty("scope") String scope,
            @JsonProperty("token_type") String tokenType,
            @JsonProperty("error") String error,
            @JsonProperty("error_description") String errorDescription
    ) {
        @Override
        public String toString() {
            return "GitHubTokenResponse[accessToken=[REDACTED], scope=" + scope + ", error=" + error + "]";
        }
    }

    record GitHubUser(
            @JsonProperty("id") Long id,
            @JsonProperty("login") String login,
            @JsonProperty("name") String name
    ) {
        @Override
        public String toString() {
            return "GitHubUser[id=" + id + "]";
        }
    }

    record GitHubEmail(
            @JsonProperty("email") String email,
            @JsonProperty("primary") Boolean primary,
            @JsonProperty("verified") Boolean verified,
            @JsonProperty("visibility") String visibility
    ) {
        @Override
        public String toString() {
            return "GitHubEmail[primary=" + primary + ", verified=" + verified + "]";
        }
    }
}
