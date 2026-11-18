package study.ancora.library.pipeline;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Preleva i lavori in coda su PostgreSQL con SELECT ... FOR UPDATE SKIP LOCKED
 * ed esegue la pipeline con fino a 3 tentativi per errori transitori (SPEC.md Pipeline).
 */
@Service
public class DocumentJobWorker {

    public static final String JOB_TYPE_PROCESS_DOCUMENT = "PROCESS_DOCUMENT";
    private static final Logger log = LoggerFactory.getLogger(DocumentJobWorker.class);

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final DocumentPipelineService pipelineService;
    private final Clock clock;

    public DocumentJobWorker(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            DocumentPipelineService pipelineService,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = transactionTemplate;
        this.pipelineService = pipelineService;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${ancora.library.worker-poll-delay-ms:2000}")
    public void scheduledPoll() {
        while (processNextAvailableJob()) {
            // Continua a svuotare la coda finché ci sono lavori pronti
        }
    }

    public boolean processNextAvailableJob() {
        ClaimedJob job = claimNextJob();
        if (job == null) {
            return false;
        }

        try {
            if (JOB_TYPE_PROCESS_DOCUMENT.equals(job.type()) && job.documentId() != null) {
                pipelineService.processDocument(job.documentId());
            }
            markJobSucceeded(job.id());
        } catch (DocumentValidationException validationEx) {
            // Gli errori deterministici (DRM, formato non supportato, zip bomb) non vanno ritentati
            markJobFailedPermanent(job.id(), validationEx.getMessage());
        } catch (Exception transientEx) {
            handleTransientFailure(job, transientEx);
        }
        return true;
    }

    private ClaimedJob claimNextJob() {
        return transactionTemplate.execute(status -> {
            Instant now = Instant.now(clock);
            List<ClaimedJob> rows = jdbcTemplate.query(
                    """
                    UPDATE jobs
                    SET status = 'running',
                        attempts = attempts + 1,
                        locked_at = ?
                    WHERE id = (
                        SELECT id
                        FROM jobs
                        WHERE status = 'queued'
                          AND run_after <= ?
                        ORDER BY run_after ASC, created_at ASC
                        FOR UPDATE SKIP LOCKED
                        LIMIT 1
                    )
                    RETURNING id, type, document_id, attempts, max_attempts
                    """,
                    (rs, rowNum) -> new ClaimedJob(
                            rs.getObject("id", UUID.class),
                            rs.getString("type"),
                            rs.getObject("document_id", UUID.class),
                            rs.getInt("attempts"),
                            rs.getInt("max_attempts")
                    ),
                    Timestamp.from(now),
                    Timestamp.from(now)
            );
            return rows.isEmpty() ? null : rows.getFirst();
        });
    }

    private void markJobSucceeded(UUID jobId) {
        jdbcTemplate.update(
                "UPDATE jobs SET status = 'succeeded', error = NULL WHERE id = ?",
                jobId
        );
    }

    private void markJobFailedPermanent(UUID jobId, String errorMessage) {
        jdbcTemplate.update(
                "UPDATE jobs SET status = 'failed', error = ? WHERE id = ?",
                errorMessage,
                jobId
        );
    }

    private void handleTransientFailure(ClaimedJob job, Exception ex) {
        String safeReason = ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName();
        if (job.attempts() >= job.maxAttempts()) {
            log.error("Job {} reached max attempts ({}): {}", job.id(), job.maxAttempts(), ex.getClass().getSimpleName());
            markJobFailedPermanent(job.id(), "Elaborazione fallita dopo " + job.attempts() + " tentativi.");
            if (job.documentId() != null) {
                pipelineService.markFailed(
                        job.documentId(),
                        "Non siamo riusciti a elaborare il documento dopo più tentativi. Riprova a caricarlo."
                );
            }
        } else {
            Instant retryAt = Instant.now(clock).plus(Duration.ofSeconds(15L * job.attempts()));
            jdbcTemplate.update(
                    "UPDATE jobs SET status = 'queued', run_after = ?, error = ? WHERE id = ?",
                    Timestamp.from(retryAt),
                    safeReason,
                    job.id()
            );
        }
    }

    record ClaimedJob(UUID id, String type, UUID documentId, int attempts, int maxAttempts) {
    }
}
