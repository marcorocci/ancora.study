package study.ancora.library.pipeline;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryDtos;
import study.ancora.library.LibraryProperties;
import study.ancora.storage.StorageProperties;

/**
 * Orchestrazione OCR per PDF scansionati (ADR 0004, ADR 0017):
 * - rilevamento automatico post-caricamento ({@code none}, {@code recommended}, oppure {@code queued}
 *   solo se {@code OCR_AUTO_ENQUEUE=true});
 * - richiesta manuale idempotente con lock pessimistico, limiti anti-abuso e whitelist lingue (F-120..F-122, NF-08, NF-45);
 * - annullamento cross-processo atomico ({@code DELETE /api/v1/documents/{id}/ocr}) senza mai sporcare S3;
 * - esecuzione nel worker con avanzamento pagina per pagina ({@code ocr_pages_done}), heartbeat {@code locked_at}
 *   e rigenerazione di {@code render.pdf}, {@code extracted_text}, {@code tsv} e {@code document_chunks}.
 */
@Service
public class OcrPipelineService {

    public static final String JOB_TYPE_OCR_DOCUMENT = "OCR_DOCUMENT";
    static final int SHORT_PDF_MAX_PAGES = 5;
    static final int LONG_PDF_MIN_SCANNED_PAGES = 3;
    static final int LONG_PDF_MIN_SCANNED_PERCENT = 15;
    static final int AUTO_DETECT_MIN_NATIVE_TEXT_CHARS = 300;
    private static final long PROGRESS_UPDATE_MIN_INTERVAL_MS = 1_200L;
    private static final Logger log = LoggerFactory.getLogger(OcrPipelineService.class);

    private final DocumentRepository documentRepository;
    private final OcrPdfProcessor ocrPdfProcessor;
    private final PdfProcessor pdfProcessor;
    private final LanguageAndSearchConfigResolver languageResolver;
    private final DocumentChunkService documentChunkService;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final LibraryProperties libraryProperties;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    @Autowired
    public OcrPipelineService(
            DocumentRepository documentRepository,
            OcrPdfProcessor ocrPdfProcessor,
            PdfProcessor pdfProcessor,
            LanguageAndSearchConfigResolver languageResolver,
            DocumentChunkService documentChunkService,
            S3Client s3Client,
            StorageProperties storageProperties,
            LibraryProperties libraryProperties,
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            Clock clock
    ) {
        this.documentRepository = documentRepository;
        this.ocrPdfProcessor = ocrPdfProcessor;
        this.pdfProcessor = pdfProcessor;
        this.languageResolver = languageResolver;
        this.documentChunkService = documentChunkService;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.libraryProperties = libraryProperties;
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = transactionTemplate;
        this.clock = clock;
    }

    /** Costruttore di comodità per test unitari senza TransactionManager. */
    public OcrPipelineService(
            DocumentRepository documentRepository,
            OcrPdfProcessor ocrPdfProcessor,
            PdfProcessor pdfProcessor,
            LanguageAndSearchConfigResolver languageResolver,
            DocumentChunkService documentChunkService,
            S3Client s3Client,
            StorageProperties storageProperties,
            LibraryProperties libraryProperties,
            JdbcTemplate jdbcTemplate,
            Clock clock
    ) {
        this(
                documentRepository,
                ocrPdfProcessor,
                pdfProcessor,
                languageResolver,
                documentChunkService,
                s3Client,
                storageProperties,
                libraryProperties,
                jdbcTemplate,
                null,
                clock
        );
    }

    /**
     * Decide se un PDF appena caricato ha abbastanza pagine immagine prive di testo da giustificare
     * la segnalazione o l'avvio dell'OCR (F-120).
     */
    public static boolean shouldTriggerPostUploadOcr(int pageCount, int scannedPagesCount) {
        if (scannedPagesCount <= 0) {
            return false;
        }
        int totalPages = Math.max(pageCount, scannedPagesCount);
        if (totalPages <= SHORT_PDF_MAX_PAGES) {
            return true;
        }
        return scannedPagesCount >= LONG_PDF_MIN_SCANNED_PAGES
                && (scannedPagesCount * 100L) >= (totalPages * (long) LONG_PDF_MIN_SCANNED_PERCENT);
    }

    /**
     * Invocato al termine di {@code PROCESS_DOCUMENT} su un PDF: imposta {@code ocr_pages_missing_text}
     * e imposta {@code recommended} (default con {@code OCR_AUTO_ENQUEUE=false}) oppure accoda automaticamente
     * se abilitato esplicitamente da configurazione.
     */
    @Transactional
    public void configurePostUploadOcr(UUID documentId, int scannedPagesCount, String detectedLanguage) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null || !"pdf".equalsIgnoreCase(doc.getRenderKind())) {
            return;
        }
        int safeScanned = Math.max(0, scannedPagesCount);
        doc.setOcrPagesMissingText(safeScanned);
        doc.setOcrPagesDone(0);
        doc.setOcrCancelRequested(false);
        doc.setOcrError(null);
        doc.setOcrForce(false);

        int pageCount = doc.getPageCount() != null ? doc.getPageCount() : safeScanned;
        if (!shouldTriggerPostUploadOcr(pageCount, safeScanned)) {
            doc.setOcrStatus("none");
            documentRepository.save(doc);
            if (safeScanned > 0) {
                log.info("Skipped OCR recommendation for mostly-text PDF documentId={} pageCount={} imageOnlyPages={}",
                        doc.getId(), pageCount, safeScanned);
            }
            return;
        }

        boolean underAutoCap = safeScanned <= libraryProperties.ocrAutoMaxPages()
                && pageCount <= libraryProperties.ocrMaxPages();
        boolean canAutoEnqueue = libraryProperties.isOcrAutoEnqueueEnabled()
                && underAutoCap
                && ocrPdfProcessor.isAvailable()
                && countActiveOcrJobsForUser(doc.getUserId()) < libraryProperties.maxQueuedOcrPerUser();

        Instant now = Instant.now(clock);
        if (canAutoEnqueue) {
            boolean reliableNativeText = doc.getExtractedText() != null
                    && doc.getExtractedText().trim().length() >= AUTO_DETECT_MIN_NATIVE_TEXT_CHARS
                    && safeScanned * 2 < pageCount;
            String defaultLang = reliableNativeText
                    ? OcrPdfProcessor.resolveDefaultLanguageForDocument(detectedLanguage)
                    : OcrPdfProcessor.DEFAULT_OCR_LANGUAGE;
            doc.setOcrLanguage(defaultLang);
            doc.setOcrStatus("queued");
            doc.setUpdatedAt(now);
            documentRepository.save(doc);
            insertOcrJob(doc.getUserId(), doc.getId(), now);
            log.info("Auto-queued OCR job documentId={} scannedPages={} lang={}",
                    doc.getId(), safeScanned, defaultLang);
        } else {
            // Non sporca ocr_language con un rilevamento basato su pochi caratteri di rumore:
            // il client pre-seleziona l'ultima lingua OCR scelta dall'utente (o la lingua interfaccia).
            doc.setOcrLanguage(null);
            doc.setOcrStatus("recommended");
            doc.setUpdatedAt(now);
            documentRepository.save(doc);
            log.info("Marked PDF OCR as recommended documentId={} pageCount={} scannedPages={}",
                    doc.getId(), pageCount, safeScanned);
        }
    }

    /**
     * Avvia o riavvia l'OCR su richiesta esplicita dell'utente ({@code POST /api/v1/documents/{id}/ocr}).
     * Serializzato via {@code FOR UPDATE} sulla riga del documento; rifiuta con 409 se un annullamento è in corso.
     */
    @Transactional
    public void requestOcr(UUID userId, UUID documentId, LibraryDtos.RequestOcrRequest request) {
        DocumentEntity doc = documentRepository.findByIdAndUserIdForUpdate(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Documento non trovato",
                        "Il documento richiesto non esiste nella tua libreria."
                ));

        if (doc.getSampleKey() != null && !doc.getSampleKey().isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "sample-ocr-not-needed",
                    "OCR non necessario sulla guida di esempio",
                    "La guida di esempio contiene già testo nativo selezionabile e non richiede elaborazione OCR."
            );
        }

        Boolean verified = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'active' AND email_verified_at IS NOT NULL)",
                Boolean.class,
                userId
        );
        if (!Boolean.TRUE.equals(verified)) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "email-not-verified",
                    "Email non verificata",
                    "Conferma il tuo indirizzo email prima di avviare l'OCR sui tuoi documenti."
            );
        }

        if (!"pdf".equalsIgnoreCase(doc.getRenderKind())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "ocr-pdf-only",
                    "OCR disponibile solo per i PDF",
                    "Il riconoscimento ottico del testo (OCR) può essere eseguito solo sui documenti PDF."
            );
        }

        if (!"ready".equalsIgnoreCase(doc.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "document-not-ready",
                    "Documento non ancora pronto",
                    "Attendi il completamento dell'elaborazione iniziale prima di avviare l'OCR."
            );
        }

        String requestedLang;
        try {
            String rawLang = request != null && request.language() != null && !request.language().isBlank()
                    ? request.language()
                    : doc.getOcrLanguage();
            requestedLang = OcrPdfProcessor.normalizeAndValidateLanguage(rawLang);
        } catch (IllegalArgumentException ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-ocr-language",
                    "Lingua OCR non valida",
                    ex.getMessage()
            );
        }

        boolean force = request != null && Boolean.TRUE.equals(request.force());

        boolean inFlight = "queued".equalsIgnoreCase(doc.getOcrStatus())
                || "processing".equalsIgnoreCase(doc.getOcrStatus());
        if (inFlight && doc.isOcrCancelRequested()) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "ocr-cancelling",
                    "Annullamento OCR in corso",
                    "Attendi qualche secondo il completamento dell'annullamento prima di avviare un nuovo OCR."
            );
        }
        if (inFlight) {
            return;
        }

        int pageCount = doc.getPageCount() != null ? doc.getPageCount() : 0;
        if (pageCount > libraryProperties.ocrMaxPages()) {
            throw new ApiProblemException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "ocr-page-limit-exceeded",
                    "PDF troppo lungo per l'OCR automatico",
                    "Il limite massimo per singola elaborazione OCR è di "
                            + libraryProperties.ocrMaxPages() + " pagine."
            );
        }

        if (countActiveOcrJobsForUser(userId) >= libraryProperties.maxQueuedOcrPerUser()) {
            throw new ApiProblemException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "ocr-queue-limit-reached",
                    "Troppi lavori OCR già in corso",
                    "Puoi avere al massimo " + libraryProperties.maxQueuedOcrPerUser()
                            + " elaborazioni OCR contemporanee in coda. Attendi il completamento di una di esse."
            );
        }

        Instant now = Instant.now(clock);
        doc.setOcrStatus("queued");
        doc.setOcrLanguage(requestedLang);
        doc.setOcrForce(force);
        doc.setOcrPagesDone(0);
        doc.setOcrCancelRequested(false);
        doc.setOcrError(null);
        doc.setUpdatedAt(now);
        documentRepository.save(doc);

        insertOcrJob(userId, doc.getId(), now);
        log.info("Queued manual OCR job userId={} documentId={} lang={} force={}",
                userId, doc.getId(), requestedLang, force);
    }

    /**
     * Annulla un OCR in coda o segnala al worker di interrompere subito un OCR in esecuzione
     * ({@code DELETE /api/v1/documents/{id}/ocr}). Idempotente e serializzato via {@code FOR UPDATE}.
     */
    @Transactional
    public void cancelOcr(UUID userId, UUID documentId) {
        DocumentEntity doc = documentRepository.findByIdAndUserIdForUpdate(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Documento non trovato",
                        "Il documento richiesto non esiste nella tua libreria."
                ));

        boolean inFlight = "queued".equalsIgnoreCase(doc.getOcrStatus())
                || "processing".equalsIgnoreCase(doc.getOcrStatus());
        if (!inFlight) {
            return;
        }

        Instant now = Instant.now(clock);
        Timestamp ts = Timestamp.from(now);

        int cancelledQueued = jdbcTemplate.update(
                """
                UPDATE jobs
                SET status = 'cancelled',
                    error = 'Annullato dall''utente',
                    updated_at = ?
                WHERE document_id = ?
                  AND user_id = ?
                  AND type = ?
                  AND status = 'queued'
                """,
                ts,
                documentId,
                userId,
                JOB_TYPE_OCR_DOCUMENT
        );

        Long runningCount = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*)
                FROM jobs
                WHERE document_id = ?
                  AND user_id = ?
                  AND type = ?
                  AND status = 'running'
                """,
                Long.class,
                documentId,
                userId,
                JOB_TYPE_OCR_DOCUMENT
        );

        if (runningCount != null && runningCount > 0L) {
            doc.setOcrStatus("processing");
            doc.setOcrCancelRequested(true);
            doc.setUpdatedAt(now);
            documentRepository.save(doc);
            log.info("Requested cooperative cancel for running OCR job userId={} documentId={}",
                    userId, documentId);
            return;
        }

        applyCancelledResetToEntity(doc, now);
        documentRepository.save(doc);
        log.info("Cancelled queued OCR job userId={} documentId={} cancelledRows={} restoredStatus={}",
                userId, documentId, cancelledQueued, doc.getOcrStatus());
    }

    /** Overload retrocompatibile per test che invocano direttamente il servizio. */
    public void executeOcrJob(UUID documentId) {
        executeOcrJob(null, documentId);
    }

    /**
     * Eseguito dal worker asincrono ({@code JOB_TYPE_OCR_DOCUMENT}).
     * Tutte le transizioni di stato su DB usano {@link TransactionTemplate} + {@code FOR UPDATE}.
     */
    public void executeOcrJob(UUID jobId, UUID documentId) {
        long startNanos = System.nanoTime();
        OcrExecutionContext ctx = beginOcrProcessing(documentId);
        if (ctx == null) {
            return;
        }

        String tesseractLang = OcrPdfProcessor.toTesseractLanguageArg(ctx.effectiveLang());
        log.info("Starting OCR job documentId={} jobId={} lang={} tesseractLang={} pageCount={} force={}",
                documentId, jobId, ctx.effectiveLang(), tesseractLang, ctx.pageCount(), ctx.forceOcr());

        Path workDir = null;
        AtomicLong lastProgressWriteMs = new AtomicLong(0L);
        AtomicInteger lastReportedPages = new AtomicInteger(0);
        try {
            workDir = Files.createTempDirectory("ancora-ocr-" + documentId);
            Path sourcePdf = workDir.resolve("source.pdf");
            Path outputPdf = workDir.resolve("render-ocr.pdf");

            s3Client.getObject(
                    GetObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(ctx.sourceKey())
                            .build(),
                    ResponseTransformer.toFile(sourcePdf)
            );

            if (isCancelRequestedOrDeleted(documentId)) {
                throw new OcrCancelledException("Elaborazione OCR annullata prima dell'avvio di ocrmypdf.");
            }

            ocrPdfProcessor.runOcrAndLinearize(
                    sourcePdf,
                    outputPdf,
                    ctx.effectiveLang(),
                    ctx.forceOcr(),
                    doneCount -> recordProgressAndHeartbeat(
                            jobId,
                            documentId,
                            doneCount,
                            ctx.pageCount(),
                            lastProgressWriteMs,
                            lastReportedPages
                    ),
                    () -> isCancelRequestedOrDeleted(documentId)
            );

            if (isCancelRequestedOrDeleted(documentId)) {
                throw new OcrCancelledException("Elaborazione OCR annullata prima del caricamento su S3.");
            }

            PdfProcessor.PdfTextScanSummary summary = pdfProcessor.inspectPdfText(outputPdf);
            String detectedLanguage = languageResolver.detectLanguage(summary.extractedText(), ctx.existingLanguage());
            String searchConfig = LanguageAndSearchConfigResolver.toPostgresSearchConfig(detectedLanguage);

            if (isCancelRequestedOrDeleted(documentId)) {
                throw new OcrCancelledException("Elaborazione OCR annullata prima dell'upload su S3.");
            }

            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(ctx.renderKey())
                            .contentType("application/pdf")
                            .build(),
                    RequestBody.fromFile(outputPdf)
            );

            boolean saved = saveOcrReadyResultAtomic(
                    documentId,
                    ctx.renderKey(),
                    detectedLanguage,
                    searchConfig,
                    summary.pageCount(),
                    summary.extractedText(),
                    summary.scannedPagesCount(),
                    ctx.effectiveLang()
            );

            if (!saved) {
                throw new OcrCancelledException("Documento eliminato o OCR annullato al completamento.");
            }

            documentChunkService.indexRenderedFile(
                    ctx.userId(),
                    documentId,
                    "pdf",
                    "pdf",
                    outputPdf,
                    summary.extractedText(),
                    searchConfig
            );
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            log.info("OCR completed and document_chunks reindexed documentId={} jobId={} lang={} pageCount={} remainingScanned={} elapsedMs={}",
                    documentId, jobId, ctx.effectiveLang(), summary.pageCount(), summary.scannedPagesCount(), elapsedMs);
        } catch (OcrCancelledException cancelledEx) {
            markOcrCancelled(documentId);
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            log.info("Cancelled OCR job documentId={} jobId={} elapsedMs={}", documentId, jobId, elapsedMs);
            throw cancelledEx;
        } catch (DocumentValidationException ex) {
            markOcrFailed(documentId, ex.getMessage());
            throw ex;
        } catch (IOException ex) {
            throw new IllegalStateException("Errore I/O temporaneo durante l'OCR del PDF", ex);
        } finally {
            deleteDirectoryQuietly(workDir);
        }
    }

    private OcrExecutionContext beginOcrProcessing(UUID documentId) {
        return runInTransaction(() -> {
            DocumentEntity doc = lockDocumentById(documentId);
            if (doc == null || !"pdf".equalsIgnoreCase(doc.getRenderKind())) {
                return null;
            }
            if (doc.isOcrCancelRequested()) {
                applyCancelledResetToEntity(doc, Instant.now(clock));
                documentRepository.save(doc);
                throw new OcrCancelledException("Elaborazione OCR annullata prima dell'avvio.");
            }
            String sourceKey = (doc.getOriginalKey() != null && !doc.getOriginalKey().isBlank())
                    ? doc.getOriginalKey()
                    : doc.getRenderKey();
            if (sourceKey == null || sourceKey.isBlank()) {
                doc.setOcrStatus("failed");
                doc.setOcrError("File PDF sorgente non disponibile nello storage.");
                doc.setOcrForce(false);
                doc.setOcrCancelRequested(false);
                doc.setOcrPagesDone(0);
                doc.setUpdatedAt(Instant.now(clock));
                documentRepository.save(doc);
                return null;
            }

            String effectiveLang;
            try {
                effectiveLang = OcrPdfProcessor.normalizeAndValidateLanguage(doc.getOcrLanguage());
            } catch (IllegalArgumentException ex) {
                effectiveLang = OcrPdfProcessor.DEFAULT_OCR_LANGUAGE;
            }
            String renderKey = (doc.getRenderKey() != null && !doc.getRenderKey().isBlank())
                    ? doc.getRenderKey()
                    : "users/" + doc.getUserId() + "/documents/" + documentId + "/render.pdf";
            int totalPages = doc.getPageCount() != null && doc.getPageCount() > 0
                    ? doc.getPageCount()
                    : Math.max(1, doc.getOcrPagesMissingText());

            doc.setOcrStatus("processing");
            doc.setOcrPagesDone(0);
            doc.setOcrError(null);
            doc.setUpdatedAt(Instant.now(clock));
            documentRepository.save(doc);

            return new OcrExecutionContext(
                    doc.getUserId(),
                    sourceKey,
                    renderKey,
                    effectiveLang,
                    doc.isOcrForce(),
                    doc.getLanguage(),
                    totalPages
            );
        });
    }

    private boolean saveOcrReadyResultAtomic(
            UUID documentId,
            String renderKey,
            String detectedLanguage,
            String searchConfig,
            int pageCount,
            String extractedText,
            int remainingScannedPages,
            String ocrLanguage
    ) {
        Boolean saved = runInTransaction(() -> {
            DocumentEntity fresh = lockDocumentById(documentId);
            if (fresh == null || fresh.isOcrCancelRequested()) {
                if (fresh != null) {
                    applyCancelledResetToEntity(fresh, Instant.now(clock));
                    documentRepository.save(fresh);
                }
                return Boolean.FALSE;
            }
            Instant now = Instant.now(clock);
            fresh.setRenderKey(renderKey);
            if (pageCount > 0) {
                fresh.setPageCount(pageCount);
            }
            fresh.setLanguage(detectedLanguage);
            fresh.setSearchConfig(searchConfig);
            fresh.setExtractedText(extractedText);
            fresh.setOcrStatus("ready");
            fresh.setOcrLanguage(ocrLanguage);
            fresh.setOcrPagesMissingText(Math.max(0, remainingScannedPages));
            fresh.setOcrPagesDone(pageCount > 0 ? pageCount : fresh.getOcrPagesDone());
            fresh.setOcrCancelRequested(false);
            fresh.setOcrForce(false);
            fresh.setOcrError(null);
            fresh.setOcrCompletedAt(now);
            fresh.setRenderVersion(Math.max(1, fresh.getRenderVersion()) + 1);
            fresh.setUpdatedAt(now);
            documentRepository.save(fresh);
            return Boolean.TRUE;
        });
        return Boolean.TRUE.equals(saved);
    }

    public void markOcrCancelled(UUID documentId) {
        runInTransaction(() -> {
            DocumentEntity doc = lockDocumentById(documentId);
            if (doc == null) {
                return null;
            }
            applyCancelledResetToEntity(doc, Instant.now(clock));
            documentRepository.save(doc);
            return null;
        });
    }

    public void markOcrFailed(UUID documentId, String readableError) {
        runInTransaction(() -> {
            DocumentEntity doc = lockDocumentById(documentId);
            if (doc == null) {
                return null;
            }
            doc.setOcrStatus("failed");
            doc.setOcrError(readableError);
            doc.setOcrForce(false);
            doc.setOcrCancelRequested(false);
            doc.setOcrPagesDone(0);
            doc.setUpdatedAt(Instant.now(clock));
            documentRepository.save(doc);
            return null;
        });
    }

    public void markOcrRequeued(UUID documentId) {
        runInTransaction(() -> {
            DocumentEntity doc = lockDocumentById(documentId);
            if (doc == null) {
                return null;
            }
            doc.setOcrStatus("queued");
            doc.setOcrPagesDone(0);
            doc.setOcrCancelRequested(false);
            doc.setOcrError(null);
            doc.setUpdatedAt(Instant.now(clock));
            documentRepository.save(doc);
            return null;
        });
    }

    public boolean isCancelRequestedOrDeleted(UUID documentId) {
        List<Boolean> rows = jdbcTemplate.queryForList(
                "SELECT ocr_cancel_requested FROM documents WHERE id = ?",
                Boolean.class,
                documentId
        );
        return rows.isEmpty() || Boolean.TRUE.equals(rows.getFirst());
    }

    private void recordProgressAndHeartbeat(
            UUID jobId,
            UUID documentId,
            int rawDoneCount,
            int totalPages,
            AtomicLong lastWriteMs,
            AtomicInteger lastReported
    ) {
        int clamped = Math.min(Math.max(1, totalPages), Math.max(0, rawDoneCount));
        if (clamped <= lastReported.get()) {
            return;
        }
        long nowMs = clock.millis();
        boolean isFirstOrLast = clamped == 1 || clamped >= totalPages;
        if (!isFirstOrLast && (nowMs - lastWriteMs.get()) < PROGRESS_UPDATE_MIN_INTERVAL_MS) {
            return;
        }
        lastWriteMs.set(nowMs);
        lastReported.set(clamped);

        Timestamp ts = Timestamp.from(Instant.now(clock));
        jdbcTemplate.update(
                "UPDATE documents SET ocr_pages_done = ?, updated_at = ? WHERE id = ? AND ocr_status = 'processing'",
                clamped,
                ts,
                documentId
        );
        if (jobId != null) {
            jdbcTemplate.update(
                    "UPDATE jobs SET locked_at = ?, updated_at = ? WHERE id = ? AND status = 'running'",
                    ts,
                    ts,
                    jobId
            );
        }
    }

    private DocumentEntity lockDocumentById(UUID documentId) {
        return transactionTemplate != null
                ? documentRepository.findByIdForUpdate(documentId).orElse(null)
                : documentRepository.findById(documentId).orElse(null);
    }

    private <T> T runInTransaction(java.util.function.Supplier<T> action) {
        if (transactionTemplate == null) {
            return action.get();
        }
        return transactionTemplate.execute(status -> action.get());
    }

    private static void applyCancelledResetToEntity(DocumentEntity doc, Instant now) {
        String restoredStatus;
        if (doc.getOcrCompletedAt() != null && doc.getOcrPagesMissingText() == 0) {
            restoredStatus = "ready";
        } else if (doc.getOcrPagesMissingText() > 0) {
            restoredStatus = "recommended";
        } else {
            restoredStatus = "none";
        }
        doc.setOcrStatus(restoredStatus);
        doc.setOcrPagesDone(0);
        doc.setOcrCancelRequested(false);
        doc.setOcrForce(false);
        doc.setOcrError(null);
        doc.setUpdatedAt(now);
    }

    private long countActiveOcrJobsForUser(UUID userId) {
        Long count = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*)
                FROM jobs
                WHERE user_id = ?
                  AND type = ?
                  AND status IN ('queued', 'running')
                """,
                Long.class,
                userId,
                JOB_TYPE_OCR_DOCUMENT
        );
        return count != null ? count : 0L;
    }

    private void insertOcrJob(UUID userId, UUID documentId, Instant now) {
        Timestamp ts = Timestamp.from(now);
        jdbcTemplate.update(
                """
                INSERT INTO jobs (id, user_id, type, document_id, status, attempts, max_attempts, run_after, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'queued', 0, 2, ?, ?, ?)
                """,
                UUID.randomUUID(),
                userId,
                JOB_TYPE_OCR_DOCUMENT,
                documentId,
                ts,
                ts,
                ts
        );
    }

    private static void deleteDirectoryQuietly(Path dir) {
        if (dir == null || !Files.exists(dir)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }

    private record OcrExecutionContext(
            UUID userId,
            String sourceKey,
            String renderKey,
            String effectiveLang,
            boolean forceOcr,
            String existingLanguage,
            int pageCount
    ) {
    }
}
