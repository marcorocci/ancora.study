package study.ancora.library.pipeline;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.UUID;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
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
 * Orchestrazione OCR per PDF scansionati:
 * - classificazione automatica post-caricamento ({@code none}, {@code queued}, {@code recommended});
 * - richiesta manuale idempotente con limiti anti-abuso e whitelist lingue (F-120..F-122, NF-08, NF-45);
 * - esecuzione nel worker con rigenerazione automatica di {@code render.pdf}, {@code extracted_text},
 *   {@code tsv} e {@code document_chunks} senza mai compromettere la lettura del PDF (ADR 0004).
 */
@Service
public class OcrPipelineService {

    public static final String JOB_TYPE_OCR_DOCUMENT = "OCR_DOCUMENT";
    static final int SHORT_PDF_MAX_PAGES = 5;
    static final int LONG_PDF_MIN_SCANNED_PAGES = 3;
    static final int LONG_PDF_MIN_SCANNED_PERCENT = 15;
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
    private final Clock clock;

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
        this.documentRepository = documentRepository;
        this.ocrPdfProcessor = ocrPdfProcessor;
        this.pdfProcessor = pdfProcessor;
        this.languageResolver = languageResolver;
        this.documentChunkService = documentChunkService;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.libraryProperties = libraryProperties;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    /**
     * Decide se un PDF appena caricato ha abbastanza pagine immagine prive di testo da giustificare
     * l'avvio automatico o la raccomandazione dell'OCR (F-120).
     *
     * <p>Evita falsi positivi sui libri digitali nativi che contengono copertina, quarta di copertina,
     * frontespizi grafici o singole figure/tavole a piena pagina senza testo selezionabile:
     * - PDF brevi (<= 5 pagine, es. singole scansioni o mini-dispense): basta 1 pagina scansionata;
     * - PDF più lunghi (> 5 pagine): servono almeno 3 pagine scansionate E almeno il 15% del totale.
     * L'OCR resta comunque avviabile manualmente su qualsiasi PDF pronto.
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
     * e decide se accodare automaticamente {@code OCR_DOCUMENT} o segnalarlo come {@code recommended}.
     */
    @Transactional
    public void configurePostUploadOcr(UUID documentId, int scannedPagesCount, String detectedLanguage) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null || !"pdf".equalsIgnoreCase(doc.getRenderKind())) {
            return;
        }
        int safeScanned = Math.max(0, scannedPagesCount);
        doc.setOcrPagesMissingText(safeScanned);
        doc.setOcrError(null);
        doc.setOcrForce(false);

        int pageCount = doc.getPageCount() != null ? doc.getPageCount() : safeScanned;
        if (!shouldTriggerPostUploadOcr(pageCount, safeScanned)) {
            doc.setOcrStatus("none");
            documentRepository.save(doc);
            if (safeScanned > 0) {
                log.info("Skipped auto-OCR for mostly-text PDF documentId={} pageCount={} imageOnlyPages={}",
                        doc.getId(), pageCount, safeScanned);
            }
            return;
        }

        String defaultLang = OcrPdfProcessor.resolveDefaultLanguageForDocument(detectedLanguage);
        doc.setOcrLanguage(defaultLang);

        boolean underAutoCap = safeScanned <= libraryProperties.ocrAutoMaxPages()
                && pageCount <= libraryProperties.ocrMaxPages();
        boolean canAutoEnqueue = libraryProperties.isOcrAutoEnqueueEnabled()
                && underAutoCap
                && ocrPdfProcessor.isAvailable()
                && countActiveOcrJobsForUser(doc.getUserId()) < libraryProperties.maxQueuedOcrPerUser();

        if (canAutoEnqueue) {
            Instant now = Instant.now(clock);
            doc.setOcrStatus("queued");
            doc.setUpdatedAt(now);
            documentRepository.save(doc);
            insertOcrJob(doc.getUserId(), doc.getId(), now);
            log.info("Auto-queued OCR job documentId={} scannedPages={} lang={}",
                    doc.getId(), safeScanned, defaultLang);
        } else {
            doc.setOcrStatus("recommended");
            doc.setUpdatedAt(Instant.now(clock));
            documentRepository.save(doc);
            log.info("Marked PDF OCR as recommended documentId={} scannedPages={}", doc.getId(), safeScanned);
        }
    }

    /**
     * Avvia o riavvia l'OCR su richiesta dell'utente (POST /api/v1/documents/{id}/ocr).
     * Idempotente se l'OCR è già in coda o in esecuzione.
     */
    @Transactional
    public void requestOcr(UUID userId, UUID documentId, LibraryDtos.RequestOcrRequest request) {
        DocumentEntity doc = documentRepository.findByIdAndUserId(documentId, userId)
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

        if ("queued".equalsIgnoreCase(doc.getOcrStatus()) || "processing".equalsIgnoreCase(doc.getOcrStatus())) {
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
        doc.setOcrError(null);
        doc.setUpdatedAt(now);
        documentRepository.save(doc);

        insertOcrJob(userId, doc.getId(), now);
        log.info("Queued manual OCR job userId={} documentId={} lang={} force={}",
                userId, doc.getId(), requestedLang, force);
    }

    /**
     * Eseguito dal worker asincrono ({@code JOB_TYPE_OCR_DOCUMENT}).
     */
    public void executeOcrJob(UUID documentId) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null || !"pdf".equalsIgnoreCase(doc.getRenderKind())) {
            return;
        }

        String sourceKey = (doc.getOriginalKey() != null && !doc.getOriginalKey().isBlank())
                ? doc.getOriginalKey()
                : doc.getRenderKey();
        if (sourceKey == null || sourceKey.isBlank()) {
            markOcrFailed(documentId, "File PDF sorgente non disponibile nello storage.");
            return;
        }

        String effectiveLang;
        try {
            effectiveLang = OcrPdfProcessor.normalizeAndValidateLanguage(doc.getOcrLanguage());
        } catch (IllegalArgumentException ex) {
            effectiveLang = OcrPdfProcessor.DEFAULT_OCR_LANGUAGE;
        }
        boolean forceOcr = doc.isOcrForce();
        String existingLanguage = doc.getLanguage();
        UUID userId = doc.getUserId();

        markOcrProcessing(documentId);

        Path workDir = null;
        try {
            workDir = Files.createTempDirectory("ancora-ocr-" + documentId);
            Path sourcePdf = workDir.resolve("source.pdf");
            Path outputPdf = workDir.resolve("render-ocr.pdf");

            s3Client.getObject(
                    GetObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(sourceKey)
                            .build(),
                    ResponseTransformer.toFile(sourcePdf)
            );

            ocrPdfProcessor.runOcrAndLinearize(sourcePdf, outputPdf, effectiveLang, forceOcr);

            if (!documentRepository.existsById(documentId)) {
                log.info("Document deleted during OCR execution, skipping upload documentId={}", documentId);
                return;
            }

            PdfProcessor.PdfTextScanSummary summary = pdfProcessor.inspectPdfText(outputPdf);
            String detectedLanguage = languageResolver.detectLanguage(summary.extractedText(), existingLanguage);
            String searchConfig = LanguageAndSearchConfigResolver.toPostgresSearchConfig(detectedLanguage);

            String renderKey = (doc.getRenderKey() != null && !doc.getRenderKey().isBlank())
                    ? doc.getRenderKey()
                    : "users/" + userId + "/documents/" + documentId + "/render.pdf";

            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(renderKey)
                            .contentType("application/pdf")
                            .build(),
                    RequestBody.fromFile(outputPdf)
            );

            boolean saved = saveOcrReadyResult(
                    documentId,
                    renderKey,
                    detectedLanguage,
                    searchConfig,
                    summary.pageCount(),
                    summary.extractedText(),
                    summary.scannedPagesCount(),
                    effectiveLang
            );

            if (saved) {
                documentChunkService.indexRenderedFile(
                        userId,
                        documentId,
                        "pdf",
                        "pdf",
                        outputPdf,
                        summary.extractedText(),
                        searchConfig
                );
                log.info("OCR completed and document_chunks reindexed documentId={} lang={} remainingScanned={}",
                        documentId, effectiveLang, summary.scannedPagesCount());
            }
        } catch (DocumentValidationException ex) {
            markOcrFailed(documentId, ex.getMessage());
            throw ex;
        } catch (IOException ex) {
            throw new IllegalStateException("Errore I/O temporaneo durante l'OCR del PDF", ex);
        } finally {
            deleteDirectoryQuietly(workDir);
        }
    }

    @Transactional
    protected void markOcrProcessing(UUID documentId) {
        documentRepository.findById(documentId).ifPresent(doc -> {
            doc.setOcrStatus("processing");
            doc.setOcrError(null);
            doc.setUpdatedAt(Instant.now(clock));
            documentRepository.save(doc);
        });
    }

    @Transactional
    protected boolean saveOcrReadyResult(
            UUID documentId,
            String renderKey,
            String detectedLanguage,
            String searchConfig,
            int pageCount,
            String extractedText,
            int remainingScannedPages,
            String ocrLanguage
    ) {
        DocumentEntity fresh = documentRepository.findById(documentId).orElse(null);
        if (fresh == null) {
            return false;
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
        fresh.setOcrForce(false);
        fresh.setOcrError(null);
        fresh.setOcrCompletedAt(now);
        fresh.setRenderVersion(Math.max(1, fresh.getRenderVersion()) + 1);
        fresh.setUpdatedAt(now);
        documentRepository.save(fresh);
        return true;
    }

    @Transactional
    public void markOcrFailed(UUID documentId, String readableError) {
        documentRepository.findById(documentId).ifPresent(doc -> {
            doc.setOcrStatus("failed");
            doc.setOcrError(readableError);
            doc.setOcrForce(false);
            doc.setUpdatedAt(Instant.now(clock));
            documentRepository.save(doc);
        });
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
}
