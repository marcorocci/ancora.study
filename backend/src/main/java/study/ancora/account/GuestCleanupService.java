package study.ancora.account;

import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Pulizia oraria delle sandbox ospite scadute nel worker (F-67, ADR 0016):
 * - Elabora fino a 5 batch da 200 ospiti scaduti per ogni esecuzione.
 * - Esegue prima il cleanup S3 tramite {@link AccountService#tryPurgeUserStoragePrefix(UUID)}:
 *   se S3 non risponde o fallisce, salta quell'utente per evitare file orfani e riprova al giro dopo.
 * - Revoca tutte le sessioni JDBC, poi in una singola transazione calcola l'engagement reale,
 *   elimina la riga {@code users} (cascade) e aggiorna {@code guest_demo_daily_stats.sessions_engaged}
 *   sul giorno UTC di {@code created_at} solo se {@code deleted == 1}.
 */
@Service
public class GuestCleanupService {

    private static final Logger log = LoggerFactory.getLogger(GuestCleanupService.class);
    private static final int BATCH_SIZE = 200;
    private static final int MAX_BATCHES_PER_SWEEP = 5;

    private final AccountService accountService;
    private final SessionManager sessionManager;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    public GuestCleanupService(
            AccountService accountService,
            SessionManager sessionManager,
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager transactionManager,
            Clock clock
    ) {
        this.accountService = accountService;
        this.sessionManager = sessionManager;
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    @Scheduled(cron = "${ancora.guest.cleanup-cron:0 37 * * * *}")
    public void scheduledSweep() {
        int purged = purgeExpiredGuests();
        if (purged > 0) {
            log.info("Guest sandbox cleanup purged {} expired sessions", purged);
        }
    }

    public int purgeExpiredGuests() {
        Instant now = Instant.now(clock);
        int totalPurged = 0;

        for (int batch = 0; batch < MAX_BATCHES_PER_SWEEP; batch++) {
            List<ExpiredGuestRow> expired = jdbcTemplate.query(
                    """
                    SELECT id, created_at
                    FROM users
                    WHERE is_guest = TRUE
                      AND guest_expires_at <= ?
                    ORDER BY guest_expires_at ASC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> new ExpiredGuestRow(
                            rs.getObject("id", UUID.class),
                            rs.getTimestamp("created_at").toInstant()
                    ),
                    Timestamp.from(now),
                    BATCH_SIZE
            );

            if (expired.isEmpty()) {
                break;
            }

            int purgedInBatch = 0;
            for (ExpiredGuestRow row : expired) {
                boolean s3Cleaned = accountService.tryPurgeUserStoragePrefix(row.id());
                if (!s3Cleaned) {
                    log.warn("Deferring DB purge for expired guest userId={} because S3 cleanup failed", row.id());
                    continue;
                }

                sessionManager.deleteAllUserSessions(row.id());

                Boolean deleted = transactionTemplate.execute(status -> {
                    boolean engaged = hasRealGuestEngagement(row.id());
                    int count = jdbcTemplate.update(
                            "DELETE FROM users WHERE id = ? AND is_guest = TRUE",
                            row.id()
                    );
                    if (count == 1 && engaged) {
                        LocalDate createdUtcDay = LocalDate.ofInstant(row.createdAt(), ZoneOffset.UTC);
                        jdbcTemplate.update(
                                """
                                INSERT INTO guest_demo_daily_stats (day, sessions_created, sessions_engaged, updated_at)
                                VALUES (?, 0, 1, ?)
                                ON CONFLICT (day)
                                DO UPDATE SET
                                    sessions_engaged = guest_demo_daily_stats.sessions_engaged + 1,
                                    updated_at = EXCLUDED.updated_at
                                """,
                                Date.valueOf(createdUtcDay),
                                Timestamp.from(now)
                        );
                    }
                    return count == 1;
                });

                if (Boolean.TRUE.equals(deleted)) {
                    purgedInBatch++;
                    totalPurged++;
                }
            }

            if (expired.size() < BATCH_SIZE || purgedInBatch == 0) {
                break;
            }
        }

        return totalPurged;
    }

    private boolean hasRealGuestEngagement(UUID guestId) {
        Boolean engaged = jdbcTemplate.queryForObject(
                """
                SELECT (
                    EXISTS (SELECT 1 FROM highlights WHERE user_id = ? AND is_sample_seed = FALSE)
                    OR EXISTS (SELECT 1 FROM notes WHERE user_id = ? AND is_sample_seed = FALSE)
                    OR EXISTS (SELECT 1 FROM cards WHERE user_id = ? AND is_sample_seed = FALSE)
                    OR EXISTS (SELECT 1 FROM review_logs WHERE user_id = ?)
                )
                """,
                Boolean.class,
                guestId,
                guestId,
                guestId,
                guestId
        );
        return Boolean.TRUE.equals(engaged);
    }

    private record ExpiredGuestRow(UUID id, Instant createdAt) {
    }
}
