package study.ancora.account;

import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;
import study.ancora.common.error.ApiProblemException;

/**
 * Logica neutrale condivisa fra i provider OAuth social (Google F-06 e GitHub F-09):
 * creazione account verificato (F-07), unificazione sicura anti-pre-account-takeover,
 * verifica stato attivo, timeout HTTP espliciti e redirect errore verso /login.
 */
@Component
public class SocialAccountLinker {

    private static final Duration OAUTH_CONNECT_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration OAUTH_READ_TIMEOUT = Duration.ofSeconds(10);

    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;

    public SocialAccountLinker(
            UserRepository userRepository,
            UserSettingsRepository settingsRepository
    ) {
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
    }

    public UserEntity createBaseSocialUser(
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

    /**
     * Unifica un utente esistente tramite email verificata dal provider OAuth (F-06, F-09).
     * Se l'account email preesistente non era ancora verificato, cancella la password
     * e imposta emailVerifiedAt per impedire pre-account takeover (anche nel flusso pending -> complete).
     */
    public void linkExistingUserOnVerifiedSocial(
            UserEntity existingUser,
            String displayName,
            Instant now
    ) {
        ensureActive(existingUser);
        if (existingUser.getEmailVerifiedAt() == null) {
            existingUser.setPasswordHash(null);
            existingUser.setEmailVerifiedAt(now);
        }
        if ((existingUser.getDisplayName() == null || existingUser.getDisplayName().isBlank())
                && displayName != null && !displayName.isBlank()) {
            existingUser.setDisplayName(truncate(displayName.trim(), 120));
        }
        touchActive(existingUser, now);
    }

    public void touchActive(UserEntity user, Instant now) {
        user.setLastActiveAt(now);
        user.setInactivityWarnedAt(null);
        user.setInactivityFilesPurgedAt(null);
        userRepository.save(user);
    }

    public static void ensureActive(UserEntity user) {
        if (!"active".equalsIgnoreCase(user.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "account-suspended",
                    "Account sospeso",
                    "Questo account è stato sospeso."
            );
        }
    }

    public static RestClient buildTimeoutRestClient(RestClient.Builder builder) {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(OAUTH_CONNECT_TIMEOUT)
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(OAUTH_READ_TIMEOUT);
        return builder.requestFactory(requestFactory).build();
    }

    public static String computeS256Challenge(String verifier) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 non disponibile", ex);
        }
    }

    public static boolean constantTimeEquals(String expected, String actual) {
        if (expected == null || actual == null) {
            return false;
        }
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                actual.getBytes(StandardCharsets.UTF_8)
        );
    }

    public static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    public static boolean isYouTubePlaceholderSubject(String subject) {
        return subject != null && subject.startsWith("yt-");
    }

    public static ResponseEntity<Void> oauthErrorRedirect(
            String publicBaseUrl,
            String provider,
            String errorCode
    ) {
        String safeCode = (errorCode == null || errorCode.isBlank()) ? "provider-error" : errorCode;
        URI target = UriComponentsBuilder.fromUriString(publicBaseUrl + "/login")
                .queryParam("oauthError", safeCode)
                .queryParam("provider", provider)
                .build()
                .encode()
                .toUri();
        return ResponseEntity.status(HttpStatus.FOUND)
                .location(target)
                .build();
    }
}
