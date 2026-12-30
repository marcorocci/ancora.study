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
import study.ancora.billing.BillingProperties;
import study.ancora.library.LibraryProperties;
import study.ancora.media.MediaPipelineService;
import study.ancora.media.MediaTranscriptionService;

/**
 * Preleva i lavori in coda su PostgreSQL con SELECT ... FOR UPDATE SKIP LOCKED
 * ed esegue le pipeline documenti, media e OCR con priorità agli upload interattivi,
 * gestione annullamento cooperativo OCR, recupero automatico dei job {@code running} orfani
 * con soglie per tipo e fino a 3 tentativi per errori transitori (SPEC.md Pipeline, ADR 0004, ADR 0017, NF-45).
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
    private final LibraryProperties libraryProperties;
    private final BillingProperties billingProperties;
    private final Clock clock;

    public DocumentJobWorker(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            DocumentPipelineService pipelineService,
            OcrPipelineService ocrPipelineService,
            MediaPipelineService mediaPipelineService,
            MediaTranscriptionService mediaTranscriptionService,
            LibraryProperties libraryProperties,
            BillingProperties billingProperties,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = transactionTemplate;
        this.pipelineService = pipelineService;
        this.ocrPipelineService = ocrPipelineService;
        this.mediaPipelineService = mediaPipelineService;
        this.mediaTranscriptionService = mediaTranscriptionService;
        this.libraryProperties = libraryProperties;
        this.billingProperties = billingProperties;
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

    /**
     * Recupera eventuali job rimasti in stato {@code running} dopo un riavvio o OOM del container worker,
     * applicando soglie di scadenza differenziate per tipo (ADR 0017):
     * - {@code OCR_DOCUMENT}: {@code ocrTimeout + processTimeout + 5m} (rinnovato da heartbeat {@code locked_at});
     * - {@code TRANSCRIBE_MEDIA}: almeno {@code 50m} (rispetta TTL 45m delle trascrizioni Pro);
     * - altri tipi: almeno {@code 15m} ({@code processTimeout + 10m}).
     */
    @Scheduled(fixedDelay = 120_000L, initialDelay = 60_000L)
    public int recoverStaleRunningJobs() {
        Instant now = Instant.now(clock);
        Duration processTimeout = libraryProperties != null && libraryProperties.processTimeout() != null
                ? libraryProperties.processTimeout()
                : Duration.ofMinutes(5);
        Duration ocrTimeout = libraryProperties != null && libraryProperties.ocrTimeout() != null
                ? libraryProperties.ocrTimeout()
                : Duration.ofMinutes(20);
        int transcribeTtlMin = billingProperties != null && billingProperties.proAi() != null
                ? Math.max(45, billingProperties.proAi().transcriptionReservationTtlMinutes())
                : 45;

        Instant ocrCutoff = now.minus(ocrTimeout.plus(processTimeout).plusMinutes(5));
        Instant transcribeCutoff = now.minus(Duration.ofMinutes(Math.max(50L, transcribeTtlMin + 5L)));
        Instant defaultCutoff = now.minus(Duration.ofMinutes(Math.max(15L, processTimeout.toMinutes() + 10L)));

        Integer recovered = transactionTemplate.execute(status -> {
            List<ClaimedJob> stale = jdbcTemplate.query(
                    """
                    SELECT id, type, document_id, attempts, max_attempts
                    FROM jobs
                    WHERE status = 'running'
                      AND locked_at IS NOT NULL
                      AND (
                          (type = 'OCR_DOCUMENT' AND locked_at < ?)
                          OR (type = 'TRANSCRIBE_MEDIA' AND locked_at < ?)
                          OR (type NOT IN ('OCR_DOCUMENT', 'TRANSCRIBE_MEDIA') AND locked_at < ?)
                      )
                    ORDER BY locked_at ASC
                    LIMIT 25
                    FOR UPDATE SKIP LOCKED
                    """,
                    (rs, rowNum) -> new ClaimedJob(
                            rs.getObject("id", UUID.class),
                            rs.getString("type"),
                            rs.getObject("document_id", UUID.class),
                            rs.getInt("attempts"),
                            rs.getInt("max_attempts")
                    ),
                    Timestamp.from(ocrCutoff),
                    Timestamp.from(transcribeCutoff),
                    Timestamp.from(defaultCutoff)
            );

            for (ClaimedJob job : stale) {
                if (OcrPipelineService.JOB_TYPE_OCR_DOCUMENT.equals(job.type())
                        && job.documentId() != null
                        && ocrPipelineService.isCancelRequestedOrDeleted(job.documentId())) {
                    markJobCancelled(job.id(), "Annullato dall'utente (recupero worker).");
                    ocrPipelineService.markOcrCancelled(job.documentId());
                    log.info("Recovered stale cancelled OCR job jobId={} documentId={}", job.id(), job.documentId());
                    continue;
                }

                if (job.attempts() >= job.maxAttempts()) {
                    markJobFailedPermanent(job.id(), "Elaborazione interrotta per riavvio del worker oltre il tempo massimo.");
                    if (job.documentId() != null) {
                        if (OcrPipelineService.JOB_TYPE_OCR_DOCUMENT.equals(job.type())) {
                            ocrPipelineService.markOcrFailed(
                                    job.documentId(),
                                    "L'elaborazione OCR è stata interrotta in modo imprevisto. Riprova dal lettore o dalla scheda documento."
                            );
                        } else if (JOB_TYPE_PROCESS_DOCUMENT.equals(job.type())
                                || MediaPipelineService.JOB_TYPE_PROCESS_MEDIA.equals(job.type())) {
                            pipelineService.markFailed(
                                    job.documentId(),
                                    "Elaborazione interrotta in modo imprevisto. Riprova a caricare il contenuto."
                            );
                        }
                    }
                    log.warn("Marked stale running job failed permanently jobId={} type={} attempts={}",
                            job.id(), job.type(), job.attempts());
                } else {
                    Timestamp ts = Timestamp.from(now);
                    jdbcTemplate.update(
                            "UPDATE jobs SET status = 'queued', locked_at = NULL, run_after = ?, error = ?, updated_at = ? WHERE id = ?",
                            ts,
                            "Ripristinato in coda dopo interruzione del worker.",
                            ts,
                            job.id()
                    );
                    if (OcrPipelineService.JOB_TYPE_OCR_DOCUMENT.equals(job.type()) && job.documentId() != null) {
                        ocrPipelineService.markOcrRequeued(job.documentId());
                    }
                    log.warn("Re-queued stale running job jobId={} type={} attempts={}",
                            job.id(), job.type(), job.attempts());
                }
            }
            return stale.size();
        });
        return recovered != null ? recovered : 0;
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
                            ocrPipelineService.executeOcrJob(job.id(), job.documentId());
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
        } catch (OcrCancelledException cancelledEx) {
            markJobCancelled(job.id(), cancelledEx.getMessage());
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

    private void markJobCancelled(UUID jobId, String reason) {
        jdbcTemplate.update(
                "UPDATE jobs SET status = 'cancelled', error = ? WHERE id = ?",
                reason != null ? reason : "Annullato dall'utente",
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
