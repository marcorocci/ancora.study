package study.ancora.account;

import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.common.error.ApiProblemException;
import study.ancora.mail.EmailService;

/**
 * Gestione registrazione, verifica email, login, reset password (F-01, F-02, F-03, F-07, NF-02, NF-10).
 */
@Service
public class AuthService {

    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final EmailTokenRepository emailTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final TokenHasher tokenHasher;
    private final EmailService emailService;
    private final SessionManager sessionManager;
    private final AuthProperties authProperties;
    private final Clock clock;
    private final String dummyPasswordHash;

    public AuthService(
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            EmailTokenRepository emailTokenRepository,
            PasswordEncoder passwordEncoder,
            TokenHasher tokenHasher,
            EmailService emailService,
            SessionManager sessionManager,
            AuthProperties authProperties,
            Clock clock
    ) {
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.emailTokenRepository = emailTokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.tokenHasher = tokenHasher;
        this.emailService = emailService;
        this.sessionManager = sessionManager;
        this.authProperties = authProperties;
        this.clock = clock;
        this.dummyPasswordHash = passwordEncoder.encode("ancora-constant-time-dummy-password");
    }

    @Transactional
    public UserEntity register(AuthDtos.RegisterRequest request) {
        requireConsent(request.ageConfirmed(), request.termsAccepted());

        String normalizedEmail = normalizeEmail(request.email());
        if (userRepository.findByEmailIgnoreCase(normalizedEmail).isPresent()) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "email-already-registered",
                    "Email già registrata",
                    "Esiste già un account con questa email. Prova ad accedere."
            );
        }

        Instant now = Instant.now(clock);
        String locale = normalizeLocale(request.locale());

        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(normalizedEmail);
        user.setDisplayName(defaultDisplayName(normalizedEmail));
        user.setPasswordHash(passwordEncoder.encode(request.password()));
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

        issueAndSendVerificationToken(user, now);
        return user;
    }

    @Transactional
    public UserEntity login(AuthDtos.LoginRequest request) {
        String normalizedEmail = normalizeEmail(request.email());
        UserEntity user = userRepository.findByEmailIgnoreCase(normalizedEmail).orElse(null);

        if (user == null || user.getPasswordHash() == null) {
            passwordEncoder.matches(request.password(), dummyPasswordHash);
            throw invalidCredentials();
        }

        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw invalidCredentials();
        }

        if (!"active".equalsIgnoreCase(user.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "account-suspended",
                    "Account sospeso",
                    "Questo account è stato sospeso. Contatta l'assistenza per maggiori informazioni."
            );
        }

        Instant now = Instant.now(clock);
        user.setLastActiveAt(now);
        user.setInactivityWarnedAt(null);
        user.setInactivityFilesPurgedAt(null);
        return userRepository.save(user);
    }

    @Transactional
    public void verifyEmail(String rawToken) {
        Instant now = Instant.now(clock);
        String hash = tokenHasher.sha256Hex(rawToken.trim());

        EmailTokenEntity token = emailTokenRepository.findByTokenHashAndType(hash, "verify")
                .orElseThrow(AuthService::invalidOrExpiredToken);

        int consumed = emailTokenRepository.consumeValidToken(hash, "verify", now);
        if (consumed == 0) {
            throw invalidOrExpiredToken();
        }

        UserEntity user = userRepository.findById(token.getUserId())
                .orElseThrow(AuthService::invalidOrExpiredToken);
        if (user.getEmailVerifiedAt() == null) {
            user.setEmailVerifiedAt(now);
            userRepository.save(user);
        }
    }

    @Transactional
    public void resendVerificationEmail(UUID userId) {
        UserEntity user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.UNAUTHORIZED,
                        "unauthorized",
                        "Autenticazione richiesta",
                        "Utente non trovato."
                ));
        if (user.isGuest()) {
            throw GuestGuard.guestActionNotAllowed();
        }
        if (user.getEmailVerifiedAt() != null) {
            return;
        }
        Instant now = Instant.now(clock);
        emailTokenRepository.invalidateUnusedByUserAndType(userId, "verify", now);
        issueAndSendVerificationToken(user, now);
    }

    @Transactional
    public void requestPasswordReset(String rawEmail) {
        String normalizedEmail = normalizeEmail(rawEmail);
        UserEntity user = userRepository.findByEmailIgnoreCase(normalizedEmail).orElse(null);
        if (user == null || user.isGuest() || !"active".equalsIgnoreCase(user.getStatus())) {
            return;
        }

        Instant now = Instant.now(clock);
        emailTokenRepository.invalidateUnusedByUserAndType(user.getId(), "reset", now);

        String rawToken = tokenHasher.generateRawToken();
        EmailTokenEntity tokenEntity = new EmailTokenEntity();
        tokenEntity.setId(UUID.randomUUID());
        tokenEntity.setUserId(user.getId());
        tokenEntity.setType("reset");
        tokenEntity.setTokenHash(tokenHasher.sha256Hex(rawToken));
        tokenEntity.setExpiresAt(now.plus(authProperties.resetTokenTtl()));
        tokenEntity.setCreatedAt(now);
        emailTokenRepository.save(tokenEntity);

        emailService.sendPasswordResetEmail(user.getEmail(), user.getLocale(), rawToken);
    }

    @Transactional
    public void resetPassword(AuthDtos.ResetPasswordRequest request) {
        Instant now = Instant.now(clock);
        String hash = tokenHasher.sha256Hex(request.token().trim());

        EmailTokenEntity token = emailTokenRepository.findByTokenHashAndType(hash, "reset")
                .orElseThrow(AuthService::invalidOrExpiredToken);

        int consumed = emailTokenRepository.consumeValidToken(hash, "reset", now);
        if (consumed == 0) {
            throw invalidOrExpiredToken();
        }

        UserEntity user = userRepository.findById(token.getUserId())
                .orElseThrow(AuthService::invalidOrExpiredToken);

        user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
        if (user.getEmailVerifiedAt() == null) {
            user.setEmailVerifiedAt(now);
        }
        user.setLastActiveAt(now);
        user.setInactivityWarnedAt(null);
        user.setInactivityFilesPurgedAt(null);
        userRepository.save(user);

        sessionManager.deleteAllUserSessions(user.getId());
    }

    public static void requireConsent(Boolean ageConfirmed, Boolean termsAccepted) {
        if (!Boolean.TRUE.equals(ageConfirmed)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "age-confirmation-required",
                    "Dichiarazione dell'età obbligatoria",
                    "Devi dichiarare di avere almeno 14 anni per creare un account."
            );
        }
        if (!Boolean.TRUE.equals(termsAccepted)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "terms-acceptance-required",
                    "Accettazione termini obbligatoria",
                    "Devi accettare i termini d'uso e l'informativa privacy per continuare."
            );
        }
    }

    static String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * Normalizzazione canonica anti-alias usata solo per l'impronta HMAC dei crediti di prova (F-191):
     * per gmail.com/googlemail.com unifica il dominio, rimuove i punti e tag +... nella parte locale.
     */
    public static String canonicalizeEmailForTrial(String email) {
        if (email == null) {
            return "";
        }
        String norm = normalizeEmail(email);
        int at = norm.lastIndexOf('@');
        if (at <= 0 || at >= norm.length() - 1) {
            return norm;
        }
        String local = norm.substring(0, at);
        String domain = norm.substring(at + 1);
        if ("gmail.com".equals(domain) || "googlemail.com".equals(domain)) {
            int plus = local.indexOf('+');
            if (plus >= 0) {
                local = local.substring(0, plus);
            }
            local = local.replace(".", "");
            domain = "gmail.com";
        }
        return local + "@" + domain;
    }

    static String normalizeLocale(String locale) {
        if (locale != null && locale.trim().toLowerCase(Locale.ROOT).startsWith("en")) {
            return "en";
        }
        return "it";
    }

    static String defaultDisplayName(String email) {
        int at = email.indexOf('@');
        String prefix = at > 0 ? email.substring(0, at) : email;
        if (prefix.isEmpty()) {
            return "Utente";
        }
        return Character.toUpperCase(prefix.charAt(0)) + prefix.substring(1);
    }

    private void issueAndSendVerificationToken(UserEntity user, Instant now) {
        String rawToken = tokenHasher.generateRawToken();
        EmailTokenEntity tokenEntity = new EmailTokenEntity();
        tokenEntity.setId(UUID.randomUUID());
        tokenEntity.setUserId(user.getId());
        tokenEntity.setType("verify");
        tokenEntity.setTokenHash(tokenHasher.sha256Hex(rawToken));
        tokenEntity.setExpiresAt(now.plus(authProperties.verifyTokenTtl()));
        tokenEntity.setCreatedAt(now);
        emailTokenRepository.save(tokenEntity);

        emailService.sendVerificationEmail(user.getEmail(), user.getLocale(), rawToken);
    }

    private static ApiProblemException invalidCredentials() {
        return new ApiProblemException(
                HttpStatus.UNAUTHORIZED,
                "invalid-credentials",
                "Credenziali non valide",
                "Email o password non corretti."
        );
    }

    private static ApiProblemException invalidOrExpiredToken() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-or-expired-token",
                "Link non valido o scaduto",
                "Questo link non è valido, è già stato utilizzato oppure è scaduto."
        );
    }
}
