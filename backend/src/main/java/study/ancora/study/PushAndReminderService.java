package study.ancora.study;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClient;
import study.ancora.common.crypto.SecurityProperties;
import study.ancora.common.error.ApiProblemException;
import study.ancora.mail.EmailService;

/**
 * Gestione sottoscrizioni Web Push VAPID (F-56), invio giornaliero dei promemoria
 * all'orario e nel fuso scelti dall'utente solo se ci sono carte in scadenza,
 * rimozione automatica dei dispositivi rifiutati (404/410) e disattivazione email in un tocco (F-57).
 */
@Service
public class PushAndReminderService {

    private static final Logger log = LoggerFactory.getLogger(PushAndReminderService.class);

    private final JdbcTemplate jdbcTemplate;
    private final WebPushCrypto webPushCrypto;
    private final StudyProperties studyProperties;
    private final EmailService emailService;
    private final RestClient restClient;
    private final byte[] unsubscribeHmacKey;
    private final Clock clock;

    public PushAndReminderService(
            JdbcTemplate jdbcTemplate,
            WebPushCrypto webPushCrypto,
            StudyProperties studyProperties,
            SecurityProperties securityProperties,
            EmailService emailService,
            RestClient.Builder restClientBuilder,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.webPushCrypto = webPushCrypto;
        this.studyProperties = studyProperties;
        this.emailService = emailService;
        this.restClient = restClientBuilder.build();
        this.unsubscribeHmacKey = Base64.getDecoder().decode(securityProperties.masterKey().trim());
        this.clock = clock;
    }

    public StudyDtos.VapidPublicKeyResponse getVapidPublicKey() {
        return new StudyDtos.VapidPublicKeyResponse(webPushCrypto.getVapidPublicKeyBase64Url());
    }

    @Transactional
    public StudyDtos.PushSubscriptionResponse registerSubscription(
            UUID userId,
            StudyDtos.CreatePushSubscriptionRequest request
    ) {
        URI endpointUri = validatePushEndpoint(request.endpoint());
        webPushCrypto.validateSubscriptionKeys(request.p256dh(), request.auth());

        Instant now = Instant.now(clock);
        UUID newId = UUID.randomUUID();
        String trimmedUa = request.userAgent() != null && !request.userAgent().isBlank()
                ? request.userAgent().trim()
                : null;

        UUID savedId = jdbcTemplate.queryForObject(
                """
                INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, endpoint) DO UPDATE
                SET p256dh = EXCLUDED.p256dh,
                    auth = EXCLUDED.auth,
                    user_agent = EXCLUDED.user_agent
                RETURNING id
                """,
                UUID.class,
                newId,
                userId,
                endpointUri.toString(),
                request.p256dh().trim(),
                request.auth().trim(),
                trimmedUa,
                Timestamp.from(now)
        );

        log.info("Registered Web Push subscription userId={} subscriptionId={}", userId, savedId);
        return new StudyDtos.PushSubscriptionResponse(savedId, endpointUri.toString(), now);
    }

    @Transactional
    public void deleteSubscription(UUID userId, UUID subscriptionId) {
        int deleted = jdbcTemplate.update(
                "DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?",
                subscriptionId,
                userId
        );
        if (deleted == 0) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "push-subscription-not-found",
                    "Dispositivo non trovato",
                    "La sottoscrizione alle notifiche indicata non esiste nel tuo account."
            );
        }
        log.info("Deleted Web Push subscription userId={} subscriptionId={}", userId, subscriptionId);
    }

    public String generateUnsubscribeToken(UUID userId) {
        String sig = computeHmacBase64Url("reminder-unsubscribe:" + userId);
        return userId + "." + sig;
    }

    @Transactional
    public StudyDtos.UnsubscribeReminderResponse unsubscribeEmailReminders(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            throw invalidUnsubscribeToken();
        }
        String trimmed = rawToken.trim();
        int dot = trimmed.indexOf('.');
        if (dot <= 0 || dot >= trimmed.length() - 1) {
            throw invalidUnsubscribeToken();
        }
        UUID userId;
        try {
            userId = UUID.fromString(trimmed.substring(0, dot));
        } catch (IllegalArgumentException ex) {
            throw invalidUnsubscribeToken();
        }
        String providedSig = trimmed.substring(dot + 1);
        String expectedSig = computeHmacBase64Url("reminder-unsubscribe:" + userId);
        if (!WebPushCrypto.constantTimeEquals(expectedSig, providedSig)) {
            throw invalidUnsubscribeToken();
        }

        int updated = jdbcTemplate.update(
                """
                UPDATE user_settings
                SET reminder_email = FALSE, updated_at = ?
                WHERE user_id = ?
                """,
                Timestamp.from(Instant.now(clock)),
                userId
        );
        if (updated == 0) {
            Long userExists = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM users WHERE id = ?",
                    Long.class,
                    userId
            );
            if (userExists == null || userExists == 0L) {
                throw invalidUnsubscribeToken();
            }
        }
        log.info("Disabled email study reminders via one-tap unsubscribe userId={}", userId);
        return new StudyDtos.UnsubscribeReminderResponse(true);
    }

    @Scheduled(cron = "${ancora.study.reminder-cron:0 * * * * *}")
    @Transactional
    public int dispatchDueReminders() {
        Instant now = Instant.now(clock);
        List<ReminderCandidate> candidates = jdbcTemplate.query(
                """
                SELECT u.id AS user_id, u.email, u.locale,
                       s.timezone, s.reminder_time, s.reminder_push, s.reminder_email, s.last_reminder_sent_date
                FROM user_settings s
                JOIN users u ON u.id = s.user_id
                WHERE u.status = 'active'
                  AND u.is_guest = FALSE
                  AND (s.reminder_push = TRUE OR s.reminder_email = TRUE)
                """,
                (rs, rowNum) -> {
                    Date sentSql = rs.getDate("last_reminder_sent_date");
                    return new ReminderCandidate(
                            rs.getObject("user_id", UUID.class),
                            rs.getString("email"),
                            rs.getString("locale"),
                            rs.getString("timezone"),
                            rs.getTime("reminder_time").toLocalTime(),
                            rs.getBoolean("reminder_push"),
                            rs.getBoolean("reminder_email"),
                            sentSql != null ? sentSql.toLocalDate() : null
                    );
                }
        );

        int notifiedUsers = 0;
        for (ReminderCandidate c : candidates) {
            ZoneId zone = safeZone(c.timezone());
            ZonedDateTime userNow = now.atZone(zone);
            LocalDate localToday = userNow.toLocalDate();
            LocalTime localTime = userNow.toLocalTime();

            if (localToday.equals(c.lastSentDate()) || localTime.isBefore(c.reminderTime())) {
                continue;
            }

            Long dueObj = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM cards WHERE user_id = ? AND deleted_at IS NULL AND due <= ?",
                    Long.class,
                    c.userId(),
                    Timestamp.from(now)
            );
            long dueCount = dueObj != null ? dueObj : 0L;
            if (dueCount <= 0L) {
                continue;
            }

            boolean deliveredAny = false;
            if (c.reminderPush()) {
                deliveredAny |= sendWebPushToUserDevices(c.userId(), c.locale(), dueCount, now);
            }
            if (c.reminderEmail()) {
                String token = generateUnsubscribeToken(c.userId());
                emailService.sendStudyReminderEmail(c.email(), c.locale(), dueCount, token);
                deliveredAny = true;
            }

            if (deliveredAny) {
                jdbcTemplate.update(
                        "UPDATE user_settings SET last_reminder_sent_date = ? WHERE user_id = ?",
                        Date.valueOf(localToday),
                        c.userId()
                );
                notifiedUsers++;
            }
        }
        return notifiedUsers;
    }

    private boolean sendWebPushToUserDevices(UUID userId, String locale, long dueCount, Instant now) {
        List<StoredSubscription> subs = jdbcTemplate.query(
                "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?",
                (rs, rowNum) -> new StoredSubscription(
                        rs.getObject("id", UUID.class),
                        rs.getString("endpoint"),
                        rs.getString("p256dh"),
                        rs.getString("auth")
                ),
                userId
        );
        if (subs.isEmpty()) {
            return false;
        }

        boolean en = locale != null && locale.trim().toLowerCase(Locale.ROOT).startsWith("en");
        String bodyText = en
                ? (dueCount == 1 ? "You have 1 card to review" : "You have " + dueCount + " cards to review")
                : (dueCount == 1 ? "Hai 1 carta da ripassare" : "Hai " + dueCount + " carte da ripassare");
        String payloadJson = "{\"title\":\"Ancora\",\"body\":\"" + bodyText
                + "\",\"url\":\"/study\",\"dueCount\":" + dueCount + "}";

        boolean anySucceeded = false;
        for (StoredSubscription sub : subs) {
            try {
                URI uri = URI.create(sub.endpoint());
                String origin = uri.getScheme() + "://" + uri.getAuthority();
                String vapidAuth = webPushCrypto.buildVapidAuthorizationHeader(origin, now);
                byte[] encrypted = webPushCrypto.encryptPayloadAes128Gcm(sub.p256dh(), sub.auth(), payloadJson);

                restClient.post()
                        .uri(uri)
                        .header(HttpHeaders.AUTHORIZATION, vapidAuth)
                        .header(HttpHeaders.CONTENT_ENCODING, "aes128gcm")
                        .header("TTL", "86400")
                        .header("Urgency", "normal")
                        .contentType(MediaType.APPLICATION_OCTET_STREAM)
                        .body(encrypted)
                        .retrieve()
                        .toBodilessEntity();
                anySucceeded = true;
            } catch (HttpStatusCodeException httpEx) {
                int code = httpEx.getStatusCode().value();
                if (code == 404 || code == 410) {
                    jdbcTemplate.update("DELETE FROM push_subscriptions WHERE id = ?", sub.id());
                    log.info("Removed rejected Web Push subscription id={} status={}", sub.id(), code);
                } else {
                    log.warn("Web Push delivery returned status={} for subscriptionId={}", code, sub.id());
                }
            } catch (Exception ex) {
                log.warn("Web Push delivery failed for subscriptionId={}: {}", sub.id(), ex.getClass().getSimpleName());
            }
        }
        return anySucceeded;
    }

    private URI validatePushEndpoint(String rawEndpoint) {
        URI uri;
        try {
            uri = URI.create(rawEndpoint.trim());
        } catch (Exception ex) {
            throw invalidPushEndpoint();
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        if (host.isEmpty()) {
            throw invalidPushEndpoint();
        }
        boolean isHttps = "https".equals(scheme);
        boolean isAllowedLocalHttp = studyProperties.allowHttpPushEndpoints()
                && "http".equals(scheme)
                && ("localhost".equals(host) || "127.0.0.1".equals(host));
        if (!isHttps && !isAllowedLocalHttp) {
            throw invalidPushEndpoint();
        }
        return uri;
    }

    private String computeHmacBase64Url(String message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(unsubscribeHmacKey, "HmacSHA256"));
            byte[] digest = mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Errore calcolo firma HMAC disiscrizione promemoria", ex);
        }
    }

    private static ZoneId safeZone(String raw) {
        try {
            return ZoneId.of(raw);
        } catch (Exception ex) {
            return ZoneId.of("Europe/Rome");
        }
    }

    private static ApiProblemException invalidPushEndpoint() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-push-endpoint",
                "Endpoint Web Push non valido",
                "L'endpoint del servizio di notifica deve usare HTTPS."
        );
    }

    private static ApiProblemException invalidUnsubscribeToken() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-unsubscribe-token",
                "Link non valido",
                "Il link di disattivazione dei promemoria non è valido."
        );
    }

    private record ReminderCandidate(
            UUID userId,
            String email,
            String locale,
            String timezone,
            LocalTime reminderTime,
            boolean reminderPush,
            boolean reminderEmail,
            LocalDate lastSentDate
    ) {
    }

    private record StoredSubscription(UUID id, String endpoint, String p256dh, String auth) {
    }
}
