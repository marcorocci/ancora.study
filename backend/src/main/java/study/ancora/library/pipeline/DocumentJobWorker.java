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
import study.ancora.media.MediaPipelineService;
import study.ancora.media.MediaTranscriptionService;

/**
 * Preleva i lavori in coda su PostgreSQL con SELECT ... FOR UPDATE SKIP LOCKED
 * ed esegue le pipeline documenti, media e OCR con priorità agli upload interattivi
 * e fino a 3 tentativi per errori transitori (SPEC.md Pipeline, ADR 0004, NF-45).
 */
@Service
public class DocumentJobWorker {

    public static final String JOB_TYPE_PROCESS_DOCUMENT = "PROCESS_DOCUMENT";
    private static final Logger log = LoggerFactory.getLogger(DocumentJobWorker.class);

    private static final String FAST_TYPES_SQL =
            "('PROCESS_DOCUMENT', 'PROCESS_MEDIA', 'TRANSCRIBE_MEDIA')";
    private static final String BACKGROUND_TYPES_SQL =
            "('OCR_DOCUMENT', 'TRANSCODE_VIDEO_LOW')";

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final DocumentPipelineService pipelineService;
    private final OcrPipelineService ocrPipelineService;
    private final MediaPipelineService mediaPipelineService;
    private final MediaTranscriptionService mediaTranscriptionService;
    private final Clock clock;

    public DocumentJobWorker(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            DocumentPipelineService pipelineService,
            OcrPipelineService ocrPipelineService,
            MediaPipelineService mediaPipelineService,
            MediaTranscriptionService mediaTranscriptionService,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = transactionTemplate;
        this.pipelineService = pipelineService;
        this.ocrPipelineService = ocrPipelineService;
        this.mediaPipelineService = mediaPipelineService;
        this.mediaTranscriptionService = mediaTranscriptionService;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${ancora.library.worker-poll-delay-ms:2000}")
    public void scheduledPoll() {
        while (processNextJobInFilter(FAST_TYPES_SQL)) {
            // Svuota subito la coda interattiva (upload documenti, media, trascrizioni)
        }
    }

    @Scheduled(fixedDelayString = "${ancora.library.worker-poll-delay-ms:2000}")
    public void scheduledPollBackground() {
        while (processNextJobInFilter(BACKGROUND_TYPES_SQL)) {
            // Esegue in parallelo sul secondo thread i lavori pesanti (OCR, ricodifica 480p)
        }
    }

    public boolean processNextAvailableJob() {
        return processNextJobInFilter(null);
    }

    private boolean processNextJobInFilter(String typeInClause) {
        ClaimedJob job = claimNextJob(typeInClause);
        if (job == null) {
            return false;
        }

        try {
            if (job.documentId() != null) {
                switch (job.type()) {
                    case JOB_TYPE_PROCESS_DOCUMENT -> pipelineService.processDocument(job.documentId());
                    case OcrPipelineService.JOB_TYPE_OCR_DOCUMENT ->
                            ocrPipelineService.executeOcrJob(job.documentId());
                    case MediaPipelineService.JOB_TYPE_PROCESS_MEDIA ->
                            mediaPipelineService.processMedia(job.documentId());
                    case MediaPipelineService.JOB_TYPE_TRANSCODE_VIDEO_LOW ->
                            mediaPipelineService.transcodeVideoLow(job.documentId());
                    case MediaTranscriptionService.JOB_TYPE_TRANSCRIBE_MEDIA ->
                            mediaTranscriptionService.executeTranscriptionJob(job.documentId());
                    default -> log.warn("Unknown job type skipped: {}", job.type());
                }
            }
            markJobSucceeded(job.id());
        } catch (DocumentValidationException validationEx) {
            // Gli errori deterministici (DRM, formato non supportato, oltre 2 ore, OCR non disponibile) non vanno ritentati
            markJobFailedPermanent(job.id(), validationEx.getMessage());
            if (job.documentId() != null && OcrPipelineService.JOB_TYPE_OCR_DOCUMENT.equals(job.type())) {
                ocrPipelineService.markOcrFailed(job.documentId(), validationEx.getMessage());
            }
        } catch (Exception transientEx) {
            handleTransientFailure(job, transientEx);
        }
        return true;
    }

    private ClaimedJob claimNextJob(String typeInClause) {
        return transactionTemplate.execute(status -> {
            Instant now = Instant.now(clock);
            String typeFilter = typeInClause != null ? " AND type IN " + typeInClause + " " : "";
            String sql = """
                    UPDATE jobs
                    SET status = 'running',
                        attempts = attempts + 1,
                        locked_at = ?
                    WHERE id = (
                        SELECT id
                        FROM jobs
                        WHERE status = 'queued'
                          AND run_after <= ?
                    """ + typeFilter + """
                        ORDER BY
                          CASE
                            WHEN type IN ('PROCESS_DOCUMENT', 'PROCESS_MEDIA') THEN 0
                            WHEN type = 'TRANSCRIBE_MEDIA' THEN 1
                            ELSE 2
                          END ASC,
                          run_after ASC,
                          created_at ASC
                        FOR UPDATE SKIP LOCKED
                        LIMIT 1
                    )
                    RETURNING id, type, document_id, attempts, max_attempts
                    """;
            List<ClaimedJob> rows = jdbcTemplate.query(
                    sql,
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
                if (JOB_TYPE_PROCESS_DOCUMENT.equals(job.type())
                        || MediaPipelineService.JOB_TYPE_PROCESS_MEDIA.equals(job.type())) {
                    pipelineService.markFailed(
                            job.documentId(),
                            "Non siamo riusciti a elaborare il contenuto dopo più tentativi. Riprova a caricarlo."
                    );
                } else if (OcrPipelineService.JOB_TYPE_OCR_DOCUMENT.equals(job.type())) {
                    ocrPipelineService.markOcrFailed(
                            job.documentId(),
                            "Non siamo riusciti a completare l'OCR dopo più tentativi. Puoi riprovare dalla scheda del documento."
                    );
                }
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
