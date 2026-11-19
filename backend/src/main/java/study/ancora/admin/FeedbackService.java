package study.ancora.admin;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.error.ApiProblemException;
import study.ancora.mail.EmailService;
import study.ancora.storage.StorageProperties;

/**
 * Raccolta segnalazioni "Segnala un problema" con screenshot opzionale salvato su Garage S3
 * e notifica email immediata all'amministratore (F-63, NF-12).
 */
@Service
public class FeedbackService {

    private static final Logger log = LoggerFactory.getLogger(FeedbackService.class);
    private static final Set<String> VALID_CATEGORIES = Set.of("bug", "blocking", "suggestion");

    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final AdminProperties adminProperties;
    private final EmailService emailService;
    private final Clock clock;

    public FeedbackService(
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            S3Client s3Client,
            StorageProperties storageProperties,
            AdminProperties adminProperties,
            EmailService emailService,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.adminProperties = adminProperties;
        this.emailService = emailService;
        this.clock = clock;
    }

    @Transactional
    public AdminDtos.FeedbackResponse submitMultipart(
            UUID userId,
            String category,
            String body,
            String page,
            String platform,
            String userAgent,
            MultipartFile screenshot
    ) {
        byte[] screenshotBytes = null;
        String screenshotMime = null;
        if (screenshot != null && !screenshot.isEmpty()) {
            if (screenshot.getSize() > adminProperties.maxScreenshotBytes()) {
                throw screenshotTooLarge();
            }
            try {
                screenshotBytes = screenshot.getBytes();
                screenshotMime = screenshot.getContentType();
            } catch (Exception ex) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-screenshot",
                        "Screenshot non leggibile",
                        "Impossibile leggere l'immagine allegata."
                );
            }
        }
        return saveAndNotify(userId, category, body, page, platform, userAgent, screenshotBytes, screenshotMime);
    }

    @Transactional
    public AdminDtos.FeedbackResponse submitJson(
            UUID userId,
            AdminDtos.CreateFeedbackJsonRequest request,
            String userAgent
    ) {
        byte[] screenshotBytes = null;
        String screenshotMime = request.screenshotContentType();
        if (request.screenshotBase64() != null && !request.screenshotBase64().isBlank()) {
            String raw = request.screenshotBase64().trim();
            int commaIdx = raw.indexOf(',');
            if (raw.startsWith("data:") && commaIdx > 0) {
                String header = raw.substring(5, commaIdx);
                int semi = header.indexOf(';');
                screenshotMime = semi > 0 ? header.substring(0, semi) : header;
                raw = raw.substring(commaIdx + 1);
            }
            try {
                screenshotBytes = Base64.getDecoder().decode(raw);
            } catch (IllegalArgumentException ex) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-screenshot",
                        "Screenshot non valido",
                        "Il formato dell'immagine allegata non è valido."
                );
            }
            if (screenshotBytes.length > adminProperties.maxScreenshotBytes()) {
                throw screenshotTooLarge();
            }
        }
        return saveAndNotify(
                userId,
                request.category(),
                request.body(),
                request.page(),
                request.platform(),
                userAgent,
                screenshotBytes,
                screenshotMime
        );
    }

    private AdminDtos.FeedbackResponse saveAndNotify(
            UUID userId,
            String rawCategory,
            String rawBody,
            String rawPage,
            String rawPlatform,
            String userAgent,
            byte[] screenshotBytes,
            String declaredMime
    ) {
        UserEntity user = userRepository.findById(userId)
                .filter(u -> "active".equalsIgnoreCase(u.getStatus()))
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.FORBIDDEN,
                        "account-suspended",
                        "Operazione non consentita",
                        "Account non attivo."
                ));

        String body = rawBody == null ? "" : rawBody.trim();
        if (body.isEmpty() || body.length() > 4000) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-feedback-body",
                    "Descrizione richiesta",
                    "Inserisci una descrizione del problema (massimo 4.000 caratteri)."
            );
        }

        String category = normalizeCategory(rawCategory);
        String page = trimMax(rawPage, 500);
        String platform = rawPlatform != null && !rawPlatform.isBlank()
                ? trimMax(rawPlatform, 64)
                : inferPlatform(userAgent);

        UUID id = UUID.randomUUID();
        String screenshotKey = null;
        String screenshotContentType = null;

        if (screenshotBytes != null && screenshotBytes.length > 0) {
            DetectedImage img = detectSafeImageFormat(screenshotBytes, declaredMime);
            screenshotKey = "feedback/" + id + "/screenshot." + img.extension();
            screenshotContentType = img.mimeType();
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(screenshotKey)
                            .contentType(screenshotContentType)
                            .build(),
                    RequestBody.fromBytes(screenshotBytes)
            );
        }

        Instant now = Instant.now(clock);
        Timestamp ts = Timestamp.from(now);
        jdbcTemplate.update(
                """
                INSERT INTO feedback (
                    id, user_id, reporter_email, category, body,
                    screenshot_key, screenshot_content_type, page, platform, status,
                    created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)
                """,
                id,
                user.getId(),
                user.getEmail(),
                category,
                body,
                screenshotKey,
                screenshotContentType,
                page,
                platform,
                ts,
                ts
        );

        log.info("Stored user feedback id={} userId={} category={} hasScreenshot={}",
                id, user.getId(), category, screenshotKey != null);

        try {
            emailService.sendAdminFeedbackAlert(
                    adminProperties.alertEmail(),
                    category,
                    user.getEmail(),
                    page,
                    platform,
                    screenshotKey != null,
                    body
            );
        } catch (Exception ex) {
            log.warn("Admin feedback email notification failed for id={}: {}", id, ex.getClass().getSimpleName());
        }

        return new AdminDtos.FeedbackResponse(
                id,
                user.getEmail(),
                category,
                body,
                screenshotKey != null,
                page,
                platform,
                "new",
                now,
                now
        );
    }

    static String normalizeCategory(String raw) {
        if (raw == null || raw.isBlank()) {
            return "bug";
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        if (!VALID_CATEGORIES.contains(norm)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-feedback-category",
                    "Categoria non valida",
                    "La categoria della segnalazione deve essere bug, blocking o suggestion."
            );
        }
        return norm;
    }

    private static DetectedImage detectSafeImageFormat(byte[] bytes, String declaredMime) {
        if (bytes.length >= 8
                && (bytes[0] & 0xFF) == 0x89
                && bytes[1] == 'P'
                && bytes[2] == 'N'
                && bytes[3] == 'G') {
            return new DetectedImage("image/png", "png");
        }
        if (bytes.length >= 3
                && (bytes[0] & 0xFF) == 0xFF
                && (bytes[1] & 0xFF) == 0xD8
                && (bytes[2] & 0xFF) == 0xFF) {
            return new DetectedImage("image/jpeg", "jpg");
        }
        if (bytes.length >= 12
                && bytes[0] == 'R'
                && bytes[1] == 'I'
                && bytes[2] == 'F'
                && bytes[3] == 'F'
                && bytes[8] == 'W'
                && bytes[9] == 'E'
                && bytes[10] == 'B'
                && bytes[11] == 'P') {
            return new DetectedImage("image/webp", "webp");
        }
        throw new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-screenshot-format",
                "Formato immagine non supportato",
                "Allega uno screenshot in formato PNG, JPEG o WebP (" + (declaredMime != null ? declaredMime : "sconosciuto") + ")."
        );
    }

    private static String inferPlatform(String ua) {
        if (ua == null || ua.isBlank()) {
            return "Web";
        }
        String lower = ua.toLowerCase(Locale.ROOT);
        if (lower.contains("iphone") || lower.contains("ipad") || lower.contains("ipod")) {
            return "iOS";
        }
        if (lower.contains("android")) {
            return "Android";
        }
        return "Desktop";
    }

    private static String trimMax(String val, int max) {
        if (val == null) {
            return null;
        }
        String t = val.trim();
        if (t.isEmpty()) {
            return null;
        }
        return t.length() <= max ? t : t.substring(0, max);
    }

    private ApiProblemException screenshotTooLarge() {
        long mb = Math.max(1L, adminProperties.maxScreenshotBytes() / (1024 * 1024));
        return new ApiProblemException(
                HttpStatus.PAYLOAD_TOO_LARGE,
                "screenshot-too-large",
                "Screenshot troppo grande",
                "L'immagine allegata supera il limite massimo di " + mb + " MB."
        );
    }

    private record DetectedImage(String mimeType, String extension) {
    }
}
