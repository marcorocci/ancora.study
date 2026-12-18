package study.ancora.account;

import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.security.AncoraPrincipal;
import study.ancora.library.SampleDocumentService;
import study.ancora.library.SamplePdfGenerator;

/**
 * Orchestratore della sandbox ospite effimera 1-clic (F-67, ADR 0016):
 * - Non annotato @Transactional sul metodo pubblico: carica i 2 asset S3 della guida di esempio
 *   fuori transazione DB e poi committa in una singola {@link TransactionTemplate} atomica
 *   (controllo cap max-active + users + user_settings + documents + chunks + TOC + seed + stats),
 *   garantendo 0 righe {@code users} orfane in caso di errore S3 e 0 file S3 orfani su rollback DB.
 */
@Service
public class GuestSandboxService {

    private static final Logger log = LoggerFactory.getLogger(GuestSandboxService.class);

    private final GuestSandboxProperties properties;
    private final SamplePdfGenerator samplePdfGenerator;
    private final SampleDocumentService sampleDocumentService;
    private final AccountService accountService;
    private final UserRepository userRepository;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    public GuestSandboxService(
            GuestSandboxProperties properties,
            SamplePdfGenerator samplePdfGenerator,
            SampleDocumentService sampleDocumentService,
            AccountService accountService,
            UserRepository userRepository,
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager transactionManager,
            Clock clock
    ) {
        this.properties = properties;
        this.samplePdfGenerator = samplePdfGenerator;
        this.sampleDocumentService = sampleDocumentService;
        this.accountService = accountService;
        this.userRepository = userRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    public GuestLaunchOutcome launchOrResumeGuest(String requestedLocale) {
        if (!properties.enabled()) {
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "guest-demo-disabled",
                    "Demo temporaneamente disattivata",
                    "La modalità demo senza account è temporaneamente disattivata. Crea un account gratuito per provare Ancora."
            );
        }

        Instant now = Instant.now(clock);
        String targetLocale = SamplePdfGenerator.normalizeLang(requestedLocale);

        // Verifica se esiste già una sessione autenticata nel contesto corrente
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof AncoraPrincipal principal) {
            UserEntity current = userRepository.findById(principal.userId()).orElse(null);
            if (current != null && "active".equalsIgnoreCase(current.getStatus())) {
                if (!current.isGuest()) {
                    throw new ApiProblemException(
                            HttpStatus.CONFLICT,
                            "already-authenticated",
                            "Sei già connesso",
                            "Hai già una sessione attiva con il tuo account. Usa la tua Libreria oppure apri la guida di esempio dal tuo profilo."
                    );
                }
                if (current.getGuestExpiresAt() != null && current.getGuestExpiresAt().isAfter(now)) {
                    SampleDocumentService.SampleDocumentResult sample =
                            sampleDocumentService.createOrGetWelcomeSample(current.getId(), targetLocale, true);
                    AccountDtos.MeResponse profile = accountService.getMe(current.getId());
                    return new GuestLaunchOutcome(current, profile, sample.document().id(), true);
                }
            }
        }

        // Pre-controllo veloce del tetto attivo prima di scrivere su S3
        if (countActiveGuests(now) >= properties.maxActive()) {
            throw capacityReachedException();
        }

        SamplePdfGenerator.GeneratedSamplePdf generated = samplePdfGenerator.getWelcomeGuide(targetLocale);
        long pdfSize = generated.pdfBytes().length;
        UUID guestUserId = UUID.randomUUID();
        UUID docId = UUID.randomUUID();
        String guestEmail = "guest-" + guestUserId + "@demo.ancora.local";
        Instant expiresAt = now.plus(Duration.ofHours(properties.ttlHours()));
        String renderKey = "users/" + guestUserId + "/documents/" + docId + "/render.pdf";
        String coverKey = "users/" + guestUserId + "/documents/" + docId + "/cover.webp";

        sampleDocumentService.uploadSampleAssetsToS3(renderKey, coverKey, generated);

        try {
            transactionTemplate.executeWithoutResult(status -> {
                if (countActiveGuests(now) >= properties.maxActive()) {
                    throw capacityReachedException();
                }

                Timestamp tsNow = Timestamp.from(now);
                Timestamp tsExpires = Timestamp.from(expiresAt);

                jdbcTemplate.update(
                        """
                        INSERT INTO users (
                            id, email, display_name, password_hash, email_verified_at,
                            locale, role, status, plan, plan_tier,
                            age_confirmed_at, terms_accepted_at,
                            storage_used_bytes, video_used_bytes,
                            onboarding_done_at, last_active_at,
                            is_guest, guest_expires_at,
                            created_at, updated_at
                        )
                        VALUES (?, ?, 'Guest Demo', NULL, NULL, ?, 'user', 'active', 'free', 'free',
                                ?, ?, ?, 0, ?, ?, TRUE, ?, ?, ?)
                        """,
                        guestUserId,
                        guestEmail,
                        targetLocale,
                        tsNow,
                        tsNow,
                        pdfSize,
                        tsNow,
                        tsNow,
                        tsExpires,
                        tsNow,
                        tsNow
                );

                jdbcTemplate.update(
                        """
                        INSERT INTO user_settings (
                            user_id, translate_to, reminder_push, reminder_email, updated_at
                        )
                        VALUES (?, ?, FALSE, FALSE, ?)
                        """,
                        guestUserId,
                        targetLocale,
                        tsNow
                );

                sampleDocumentService.insertNewSampleDocumentAndSeedInTx(
                        guestUserId,
                        docId,
                        renderKey,
                        coverKey,
                        generated,
                        now
                );

                LocalDate utcDay = LocalDate.ofInstant(now, ZoneOffset.UTC);
                jdbcTemplate.update(
                        """
                        INSERT INTO guest_demo_daily_stats (day, sessions_created, sessions_engaged, updated_at)
                        VALUES (?, 1, 0, ?)
                        ON CONFLICT (day)
                        DO UPDATE SET
                            sessions_created = guest_demo_daily_stats.sessions_created + 1,
                            updated_at = EXCLUDED.updated_at
                        """,
                        Date.valueOf(utcDay),
                        tsNow
                );
            });
        } catch (RuntimeException ex) {
            sampleDocumentService.deleteS3ObjectsQuietly(List.of(renderKey, coverKey), docId);
            throw ex;
        }

        UserEntity createdUser = userRepository.findById(guestUserId)
                .orElseThrow(() -> new IllegalStateException("Guest user non trovato dopo creazione atomica"));
        AccountDtos.MeResponse profile = accountService.getMe(guestUserId);
        log.info("Created isolated guest sandbox userId={} documentId={} lang={} expiresAt={}",
                guestUserId, docId, targetLocale, expiresAt);
        return new GuestLaunchOutcome(createdUser, profile, docId, false);
    }

    public long countActiveGuests(Instant now) {
        Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM users WHERE is_guest = TRUE AND guest_expires_at > ?",
                Long.class,
                Timestamp.from(now)
        );
        return count != null ? count : 0L;
    }

    private static ApiProblemException capacityReachedException() {
        return new ApiProblemException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "guest-demo-capacity-reached",
                "Demo molto richiesta in questo momento",
                "Ci sono molte sessioni demo attive in questo momento. Riprova tra qualche minuto oppure crea subito un account gratuito."
        );
    }

    public record GuestLaunchOutcome(
            UserEntity user,
            AccountDtos.MeResponse profile,
            UUID sampleDocumentId,
            boolean reused
    ) {
    }
}
