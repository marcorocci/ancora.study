package study.ancora.account;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.servlet.http.HttpSession;
import java.io.Serial;
import java.io.Serializable;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.error.ApiProblemException;

/**
 * Accesso con Google tramite OpenID Connect + PKCE, consenso incrementale (nessuno scope YouTube al login),
 * unificazione account con email verificata e obbligo dichiarazione età >= 14 anni (F-06, F-07, NF-14).
 */
@Service
public class GoogleOAuthService {

    public static final String SESSION_OAUTH_FLOW = "ANCORA_GOOGLE_OAUTH_FLOW";
    public static final String SESSION_PENDING_GOOGLE = "ANCORA_GOOGLE_PENDING";
    private static final String OIDC_SCOPES = "openid email profile";
    private static final Duration FLOW_TTL = Duration.ofMinutes(15);

    private final GoogleOAuthProperties properties;
    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final OAuthAccountRepository oauthRepository;
    private final TokenHasher tokenHasher;
    private final EncryptionService encryptionService;
    private final RestClient restClient;
    private final Clock clock;

    public GoogleOAuthService(
            GoogleOAuthProperties properties,
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            OAuthAccountRepository oauthRepository,
            TokenHasher tokenHasher,
            EncryptionService encryptionService,
            RestClient.Builder restClientBuilder,
            Clock clock
    ) {
        this.properties = properties;
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.oauthRepository = oauthRepository;
        this.tokenHasher = tokenHasher;
        this.encryptionService = encryptionService;
        this.restClient = restClientBuilder.build();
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
                    "google-oauth-not-configured",
                    "Accesso con Google non disponibile",
                    "L'accesso con Google non è configurato su questa istanza."
            );
        }

        String state = tokenHasher.generateRawToken();
        String codeVerifier = tokenHasher.generateRawToken();
        String codeChallenge = computeS256Challenge(codeVerifier);
        boolean preConfirmed = ageConfirmed && termsAccepted;

        session.setAttribute(
                SESSION_OAUTH_FLOW,
                new OAuthFlowState(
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
                .queryParam("response_type", "code")
                .queryParam("scope", OIDC_SCOPES)
                .queryParam("state", state)
                .queryParam("code_challenge", codeChallenge)
                .queryParam("code_challenge_method", "S256")
                .build()
                .encode()
                .toUriString();
    }

    @Transactional
    public CallbackOutcome handleCallback(HttpSession session, String code, String state) {
        Instant now = Instant.now(clock);
        Object rawFlow = session.getAttribute(SESSION_OAUTH_FLOW);
        session.removeAttribute(SESSION_OAUTH_FLOW);

        if (!(rawFlow instanceof OAuthFlowState flow)
                || state == null
                || !flow.state().equals(state)
                || flow.expiresAt().isBefore(now)
                || code == null
                || code.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-oauth-state",
                    "Sessione OAuth non valida",
                    "La richiesta di accesso con Google è scaduta o non valida. Riprova."
            );
        }

        GoogleTokenResponse tokenResponse = exchangeCode(code, flow.codeVerifier());
        GoogleUserInfo userInfo = fetchUserInfo(tokenResponse.accessToken());

        if (userInfo == null || userInfo.sub() == null || userInfo.email() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "google-userinfo-error",
                    "Errore risposta Google",
                    "Impossibile leggere il profilo restituito da Google."
            );
        }

        if (!Boolean.TRUE.equals(userInfo.emailVerified())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "google-email-unverified",
                    "Email Google non verificata",
                    "L'indirizzo email del tuo account Google non risulta verificato."
            );
        }

        String normalizedEmail = AuthService.normalizeEmail(userInfo.email());

        // 1. Account Google già collegato
        OAuthAccountEntity existingOAuth = oauthRepository
                .findByProviderAndSubject("google", userInfo.sub())
                .orElse(null);

        if (existingOAuth != null) {
            UserEntity user = userRepository.findById(existingOAuth.getUserId())
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.UNAUTHORIZED,
                            "account-not-found",
                            "Account non trovato",
                            "L'account collegato non esiste più."
                    ));
            ensureActive(user);
            updateRefreshTokenIfPresent(existingOAuth, tokenResponse.refreshToken(), tokenResponse.scope(), now);
            touchActive(user, now);
            return new CallbackOutcome(user, false);
        }

        // 2. Account esistente con la stessa email verificata -> unificazione (F-06)
        UserEntity existingUser = userRepository.findByEmailIgnoreCase(normalizedEmail).orElse(null);
        if (existingUser != null) {
            ensureActive(existingUser);
            if (existingUser.getEmailVerifiedAt() == null) {
                // Evita pre-account takeover se qualcuno aveva registrato l'email senza verificarla
                existingUser.setPasswordHash(null);
                existingUser.setEmailVerifiedAt(now);
            }
            if (existingUser.getDisplayName() == null && userInfo.name() != null && !userInfo.name().isBlank()) {
                existingUser.setDisplayName(truncate(userInfo.name(), 120));
            }
            touchActive(existingUser, now);
            saveOAuthLink(existingUser.getId(), userInfo.sub(), normalizedEmail, tokenResponse.refreshToken(), now);
            return new CallbackOutcome(existingUser, false);
        }

        // 3. Nuovo utente: verifica F-07 (età >= 14 anni e termini obbligatori prima di creare l'account)
        if (flow.preConfirmedConsent()) {
            UserEntity created = createGoogleUser(
                    userInfo.sub(),
                    normalizedEmail,
                    userInfo.name(),
                    flow.locale(),
                    tokenResponse.refreshToken(),
                    now
            );
            return new CallbackOutcome(created, false);
        }

        byte[] ciphertext = null;
        byte[] nonce = null;
        if (tokenResponse.refreshToken() != null && !tokenResponse.refreshToken().isBlank()) {
            EncryptionService.EncryptedPayload encrypted = encryptionService.encrypt(tokenResponse.refreshToken());
            ciphertext = encrypted.ciphertext();
            nonce = encrypted.nonce();
        }

        session.setAttribute(
                SESSION_PENDING_GOOGLE,
                new PendingGoogleSignup(
                        userInfo.sub(),
                        normalizedEmail,
                        userInfo.name(),
                        flow.locale(),
                        ciphertext,
                        nonce,
                        now.plus(FLOW_TTL)
                )
        );
        return new CallbackOutcome(null, true);
    }

    public AuthDtos.PendingGoogleResponse getPendingSignup(HttpSession session) {
        if (session == null) {
            return new AuthDtos.PendingGoogleResponse(false, null, null);
        }
        Object raw = session.getAttribute(SESSION_PENDING_GOOGLE);
        if (!(raw instanceof PendingGoogleSignup pending) || pending.expiresAt().isBefore(Instant.now(clock))) {
            session.removeAttribute(SESSION_PENDING_GOOGLE);
            return new AuthDtos.PendingGoogleResponse(false, null, null);
        }
        return new AuthDtos.PendingGoogleResponse(true, pending.email(), pending.displayName());
    }

    @Transactional
    public UserEntity completePendingSignup(HttpSession session, AuthDtos.CompleteGoogleRequest request) {
        AuthService.requireConsent(request.ageConfirmed(), request.termsAccepted());
        Instant now = Instant.now(clock);

        Object raw = session != null ? session.getAttribute(SESSION_PENDING_GOOGLE) : null;
        if (session != null) {
            session.removeAttribute(SESSION_PENDING_GOOGLE);
        }

        if (!(raw instanceof PendingGoogleSignup pending) || pending.expiresAt().isBefore(now)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "no-pending-google-signup",
                    "Sessione Google scaduta",
                    "La sessione di registrazione con Google è scaduta. Ripeti l'accesso con Google."
            );
        }

        String locale = request.locale() != null ? AuthService.normalizeLocale(request.locale()) : pending.locale();

        UserEntity existing = userRepository.findByEmailIgnoreCase(pending.email()).orElse(null);
        if (existing != null) {
            ensureActive(existing);
            touchActive(existing, now);
            saveOAuthLinkRaw(existing.getId(), pending.subject(), pending.email(), pending.ciphertext(), pending.nonce(), now);
            return existing;
        }

        UserEntity user = createBaseGoogleUserEntity(pending.email(), pending.displayName(), locale, now);
        saveOAuthLinkRaw(user.getId(), pending.subject(), pending.email(), pending.ciphertext(), pending.nonce(), now);
        return user;
    }

    private UserEntity createGoogleUser(
            String subject,
            String email,
            String displayName,
            String locale,
            String refreshToken,
            Instant now
    ) {
        UserEntity user = createBaseGoogleUserEntity(email, displayName, locale, now);
        saveOAuthLink(user.getId(), subject, email, refreshToken, now);
        return user;
    }

    private UserEntity createBaseGoogleUserEntity(
            String email,
            String displayName,
            String locale,
            Instant now
    ) {
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName(displayName != null && !displayName.isBlank()
                ? truncate(displayName.trim(), 120)
                : AuthService.defaultDisplayName(email));
        user.setEmailVerifiedAt(now);
        user.setLocale(locale);
        user.setRole("user");
        user.setStatus("active");
        user.setPlan("free");
        user.setAgeConfirmedAt(now);
        user.setTermsAcceptedAt(now);
        user.setLastActiveAt(now);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);
        userRepository.save(user);

        UserSettingsEntity settings = new UserSettingsEntity();
        settings.setUserId(user.getId());
        settings.setTranslateTo(locale);
        settings.setUpdatedAt(now);
        settingsRepository.save(settings);

        return user;
    }

    private void saveOAuthLink(UUID userId, String subject, String email, String refreshToken, Instant now) {
        byte[] ciphertext = null;
        byte[] nonce = null;
        if (refreshToken != null && !refreshToken.isBlank()) {
            EncryptionService.EncryptedPayload encrypted = encryptionService.encrypt(refreshToken);
            ciphertext = encrypted.ciphertext();
            nonce = encrypted.nonce();
        }
        saveOAuthLinkRaw(userId, subject, email, ciphertext, nonce, now);
    }

    private void saveOAuthLinkRaw(
            UUID userId,
            String subject,
            String email,
            byte[] ciphertext,
            byte[] nonce,
            Instant now
    ) {
        // Se l'utente aveva già collegato il canale YouTube prima del login Google (placeholder subject "yt-<userId>"),
        // unifica la riga esistente preservando scopes, refresh token cifrato e channelId YouTube (F-06, NF-14).
        String ytPlaceholderSubject = "yt-" + userId;
        OAuthAccountEntity placeholder = oauthRepository
                .findAllByUserIdAndProviderOrderByUpdatedAtDesc(userId, "google")
                .stream()
                .filter(row -> ytPlaceholderSubject.equals(row.getSubject()))
                .findFirst()
                .orElse(null);
        if (placeholder != null) {
            placeholder.setSubject(subject);
            placeholder.setEmail(email);
            boolean hasYouTubeRefresh = placeholder.getScopes() != null
                    && placeholder.getScopes().contains("youtube")
                    && placeholder.getRefreshTokenCiphertext() != null
                    && placeholder.getNonce() != null;
            if (!hasYouTubeRefresh && ciphertext != null && nonce != null) {
                placeholder.setRefreshTokenCiphertext(ciphertext);
                placeholder.setNonce(nonce);
            }
            placeholder.setUpdatedAt(now);
            oauthRepository.save(placeholder);
            return;
        }

        OAuthAccountEntity oauth = new OAuthAccountEntity();
        oauth.setId(UUID.randomUUID());
        oauth.setUserId(userId);
        oauth.setProvider("google");
        oauth.setSubject(subject);
        oauth.setEmail(email);
        oauth.setScopes(OIDC_SCOPES);
        oauth.setRefreshTokenCiphertext(ciphertext);
        oauth.setNonce(nonce);
        oauth.setCreatedAt(now);
        oauth.setUpdatedAt(now);
        oauthRepository.save(oauth);
    }

    private void updateRefreshTokenIfPresent(
            OAuthAccountEntity oauth,
            String refreshToken,
            String grantedScope,
            Instant now
    ) {
        if (refreshToken != null && !refreshToken.isBlank()) {
            boolean existingHasYouTube = oauth.getScopes() != null
                    && oauth.getScopes().contains("youtube")
                    && oauth.getRefreshTokenCiphertext() != null
                    && oauth.getNonce() != null;
            boolean newHasYouTube = grantedScope != null && grantedScope.contains("youtube");
            if (existingHasYouTube && !newHasYouTube) {
                return;
            }
            EncryptionService.EncryptedPayload encrypted = encryptionService.encrypt(refreshToken);
            oauth.setRefreshTokenCiphertext(encrypted.ciphertext());
            oauth.setNonce(encrypted.nonce());
            oauth.setUpdatedAt(now);
            oauthRepository.save(oauth);
        }
    }

    private void touchActive(UserEntity user, Instant now) {
        user.setLastActiveAt(now);
        user.setInactivityWarnedAt(null);
        user.setInactivityFilesPurgedAt(null);
        userRepository.save(user);
    }

    private static void ensureActive(UserEntity user) {
        if (!"active".equalsIgnoreCase(user.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "account-suspended",
                    "Account sospeso",
                    "Questo account è stato sospeso."
            );
        }
    }

    private GoogleTokenResponse exchangeCode(String code, String codeVerifier) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("code", code);
        form.add("client_id", properties.clientId());
        form.add("client_secret", properties.clientSecret());
        form.add("redirect_uri", properties.redirectUri());
        form.add("grant_type", "authorization_code");
        form.add("code_verifier", codeVerifier);

        GoogleTokenResponse tokenResponse = restClient.post()
                .uri(properties.tokenUrl())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form)
                .retrieve()
                .body(GoogleTokenResponse.class);

        if (tokenResponse == null || tokenResponse.accessToken() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "google-token-error",
                    "Errore autenticazione Google",
                    "Impossibile completare lo scambio del codice con Google."
            );
        }
        return tokenResponse;
    }

    private GoogleUserInfo fetchUserInfo(String accessToken) {
        return restClient.get()
                .uri(properties.userinfoUrl())
                .headers(h -> h.setBearerAuth(accessToken))
                .retrieve()
                .body(GoogleUserInfo.class);
    }

    private static String computeS256Challenge(String verifier) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 non disponibile", ex);
        }
    }

    private static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    public record CallbackOutcome(UserEntity user, boolean requiresConsentCompletion) {
    }

    public record OAuthFlowState(
            String state,
            String codeVerifier,
            boolean preConfirmedConsent,
            String locale,
            Instant expiresAt
    ) implements Serializable {
        @Serial
        private static final long serialVersionUID = 1L;
    }

    public record PendingGoogleSignup(
            String subject,
            String email,
            String displayName,
            String locale,
            byte[] ciphertext,
            byte[] nonce,
            Instant expiresAt
    ) implements Serializable {
        @Serial
        private static final long serialVersionUID = 1L;
    }

    record GoogleTokenResponse(
            @JsonProperty("access_token") String accessToken,
            @JsonProperty("refresh_token") String refreshToken,
            @JsonProperty("id_token") String idToken,
            @JsonProperty("scope") String scope
    ) {
    }

    record GoogleUserInfo(
            @JsonProperty("sub") String sub,
            @JsonProperty("email") String email,
            @JsonProperty("email_verified") Boolean emailVerified,
            @JsonProperty("name") String name
    ) {
    }
}
