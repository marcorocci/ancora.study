package study.ancora.library;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.Delete;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.exam.DocumentTocService;
import study.ancora.exam.ExamDtos;
import study.ancora.library.pipeline.DocumentChunkService;
import study.ancora.storage.StorageProperties;

/**
 * Crea o restituisce in modo idempotente la guida PDF di esempio interattiva (F-66, ADR 0014):
 * - Non annotato @Transactional sul metodo pubblico, così una race su uq_documents_user_sample_key
 *   viene gestita fuori dalla transazione senza 25P02/UnexpectedRollbackException e con cleanup S3.
 * - Unico UPDATE users JDBC atomico per quota e onboarding_done_at (nessun conflitto JPA/JDBC).
 * - Ripristina automaticamente i file S3 se la riga esistente era stata purgata per inattività (F-08).
 * - Consentita anche prima della verifica email (Opzione 1A: PDF server-side ~25 KB, OCR disabilitato).
 */
@Service
public class SampleDocumentService {

    private static final Logger log = LoggerFactory.getLogger(SampleDocumentService.class);

    private final SamplePdfGenerator pdfGenerator;
    private final SampleGuideSeedService sampleGuideSeedService;
    private final DocumentRepository documentRepository;
    private final UserRepository userRepository;
    private final LibraryService libraryService;
    private final BillingEntitlementService entitlementService;
    private final DocumentChunkService documentChunkService;
    private final DocumentTocService documentTocService;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    public SampleDocumentService(
            SamplePdfGenerator pdfGenerator,
            SampleGuideSeedService sampleGuideSeedService,
            DocumentRepository documentRepository,
            UserRepository userRepository,
            LibraryService libraryService,
            BillingEntitlementService entitlementService,
            DocumentChunkService documentChunkService,
            DocumentTocService documentTocService,
            S3Client s3Client,
            StorageProperties storageProperties,
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager transactionManager,
            Clock clock
    ) {
        this.pdfGenerator = pdfGenerator;
        this.sampleGuideSeedService = sampleGuideSeedService;
        this.documentRepository = documentRepository;
        this.userRepository = userRepository;
        this.libraryService = libraryService;
        this.entitlementService = entitlementService;
        this.documentChunkService = documentChunkService;
        this.documentTocService = documentTocService;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    public SampleDocumentResult createOrGetWelcomeSample(
            UUID userId,
            String requestedLocale,
            boolean completeOnboarding
    ) {
        UserEntity user = loadActiveUser(userId);
        long docsQuotaBytes = entitlementService.docsQuotaBytes(user);
        Instant now = Instant.now(clock);

        DocumentEntity existing = documentRepository
                .findByUserIdAndSampleKey(userId, SamplePdfGenerator.WELCOME_SAMPLE_KEY)
                .orElse(null);

        if (existing != null) {
            if (existing.getHiddenAt() != null) {
                throw new ApiProblemException(
                        HttpStatus.CONFLICT,
                        "sample-hidden-by-moderation",
                        "Guida non disponibile",
                        "Questa copia della guida di esempio non è attualmente accessibile."
                );
            }
            if (existing.getRenderKey() != null && !existing.getRenderKey().isBlank()) {
                if (completeOnboarding) {
                    markOnboardingCompletedJdbc(userId, now);
                }
                return new SampleDocumentResult(libraryService.getDocument(userId, existing.getId()), false);
            }
            // F-08: i file S3 erano stati purgati dopo 13 mesi di inattività -> ripristina sulla stessa riga
            String restoreLocale = existing.getLanguage() != null && !existing.getLanguage().isBlank()
                    ? existing.getLanguage()
                    : (requestedLocale != null && !requestedLocale.isBlank() ? requestedLocale : user.getLocale());
            return restorePurgedSample(user, existing, restoreLocale, docsQuotaBytes, completeOnboarding, now);
        }

        String targetLocale = (requestedLocale != null && !requestedLocale.isBlank())
                ? requestedLocale
                : user.getLocale();
        SamplePdfGenerator.GeneratedSamplePdf generated = pdfGenerator.getWelcomeGuide(targetLocale);
        long pdfSize = generated.pdfBytes().length;

        if (user.getStorageUsedBytes() + pdfSize > docsQuotaBytes) {
            throw quotaExceededException();
        }

        UUID docId = UUID.randomUUID();
        String renderKey = "users/" + userId + "/documents/" + docId + "/render.pdf";
        String coverKey = "users/" + userId + "/documents/" + docId + "/cover.webp";

        uploadSampleAssetsToS3(renderKey, coverKey, generated);

        try {
            transactionTemplate.executeWithoutResult(status -> {
                int updatedUsers = jdbcTemplate.update(
                        """
                        UPDATE users
                        SET storage_used_bytes = storage_used_bytes + ?,
                            onboarding_done_at = CASE WHEN ? THEN COALESCE(onboarding_done_at, ?) ELSE onboarding_done_at END,
                            updated_at = ?
                        WHERE id = ?
                          AND status = 'active'
                          AND storage_used_bytes + ? <= ?
                        """,
                        pdfSize,
                        completeOnboarding,
                        Timestamp.from(now),
                        Timestamp.from(now),
                        userId,
                        pdfSize,
                        docsQuotaBytes
                );
                if (updatedUsers == 0) {
                    UserEntity latest = loadActiveUser(userId);
                    if (latest.getStorageUsedBytes() + pdfSize > entitlementService.docsQuotaBytes(latest)) {
                        throw quotaExceededException();
                    }
                    throw new ApiProblemException(
                            HttpStatus.FORBIDDEN,
                            "account-suspended",
                            "Account sospeso",
                            "Questo account non è attivo."
                    );
                }

                insertNewSampleDocumentAndSeedInTx(userId, docId, renderKey, coverKey, generated, now);
            });

            log.info("Created welcome sample document userId={} documentId={} lang={} sizeBytes={}",
                    userId, docId, generated.language(), pdfSize);
            return new SampleDocumentResult(libraryService.getDocument(userId, docId), true);
        } catch (DataIntegrityViolationException raceEx) {
            deleteS3ObjectsQuietly(List.of(renderKey, coverKey), docId);
            DocumentEntity winner = documentRepository
                    .findByUserIdAndSampleKey(userId, SamplePdfGenerator.WELCOME_SAMPLE_KEY)
                    .orElseThrow(() -> raceEx);
            if (winner.getHiddenAt() != null) {
                throw new ApiProblemException(
                        HttpStatus.CONFLICT,
                        "sample-hidden-by-moderation",
                        "Guida non disponibile",
                        "Questa copia della guida di esempio non è attualmente accessibile."
                );
            }
            if (completeOnboarding) {
                markOnboardingCompletedJdbc(userId, now);
            }
            log.info("Resolved concurrent welcome sample creation idempotently userId={} documentId={}",
                    userId, winner.getId());
            return new SampleDocumentResult(libraryService.getDocument(userId, winner.getId()), false);
        } catch (RuntimeException ex) {
            deleteS3ObjectsQuietly(List.of(renderKey, coverKey), docId);
            throw ex;
        }
    }

    private SampleDocumentResult restorePurgedSample(
            UserEntity user,
            DocumentEntity existing,
            String restoreLocale,
            long docsQuotaBytes,
            boolean completeOnboarding,
            Instant now
    ) {
        UUID userId = user.getId();
        UUID docId = existing.getId();
        SamplePdfGenerator.GeneratedSamplePdf generated = pdfGenerator.getWelcomeGuide(restoreLocale);
        long pdfSize = generated.pdfBytes().length;

        if (user.getStorageUsedBytes() + pdfSize > docsQuotaBytes) {
            throw quotaExceededException();
        }

        String renderKey = "users/" + userId + "/documents/" + docId + "/render.pdf";
        String coverKey = "users/" + userId + "/documents/" + docId + "/cover.webp";
        uploadSampleAssetsToS3(renderKey, coverKey, generated);

        try {
            Boolean restored = transactionTemplate.execute(status -> {
                int updatedDoc = jdbcTemplate.update(
                        """
                        UPDATE documents
                        SET original_key = ?,
                            render_key = ?,
                            cover_key = ?,
                            size_bytes = ?,
                            page_count = ?,
                            status = 'ready',
                            error = NULL,
                            render_version = render_version + 1,
                            updated_at = ?
                        WHERE id = ?
                          AND user_id = ?
                          AND hidden_at IS NULL
                          AND (render_key IS NULL OR render_key = '')
                        """,
                        renderKey,
                        renderKey,
                        coverKey,
                        pdfSize,
                        generated.pageCount(),
                        Timestamp.from(now),
                        docId,
                        userId
                );
                if (updatedDoc == 0) {
                    if (completeOnboarding) {
                        jdbcTemplate.update(
                                "UPDATE users SET onboarding_done_at = COALESCE(onboarding_done_at, ?), updated_at = ? WHERE id = ? AND status = 'active'",
                                Timestamp.from(now),
                                Timestamp.from(now),
                                userId
                        );
                    }
                    return false;
                }

                int updatedUser = jdbcTemplate.update(
                        """
                        UPDATE users
                        SET storage_used_bytes = storage_used_bytes + ?,
                            onboarding_done_at = CASE WHEN ? THEN COALESCE(onboarding_done_at, ?) ELSE onboarding_done_at END,
                            updated_at = ?
                        WHERE id = ?
                          AND status = 'active'
                          AND storage_used_bytes + ? <= ?
                        """,
                        pdfSize,
                        completeOnboarding,
                        Timestamp.from(now),
                        Timestamp.from(now),
                        userId,
                        pdfSize,
                        docsQuotaBytes
                );
                if (updatedUser == 0) {
                    throw quotaExceededException();
                }

                documentChunkService.indexSampleChunks(userId, docId, generated.searchConfig(), generated.chunks());
                documentTocService.saveToc(userId, docId, new ExamDtos.SaveDocumentTocRequest(generated.tocItems()));
                return true;
            });

            if (Boolean.TRUE.equals(restored)) {
                log.info("Restored purged welcome sample assets userId={} documentId={}", userId, docId);
            }
            return new SampleDocumentResult(libraryService.getDocument(userId, docId), false);
        } catch (RuntimeException ex) {
            deleteS3ObjectsQuietly(List.of(renderKey, coverKey), docId);
            throw ex;
        }
    }

    /**
     * Inserisce una nuova guida PDF di esempio + chunk + indice capitoli + seed pre-popolato
     * all'interno di una transazione già aperta (usato sia da {@link #createOrGetWelcomeSample}
     * sia dalla creazione atomica della sandbox ospite in {@code GuestSandboxService}).
     */
    public void insertNewSampleDocumentAndSeedInTx(
            UUID userId,
            UUID docId,
            String renderKey,
            String coverKey,
            SamplePdfGenerator.GeneratedSamplePdf generated,
            Instant now
    ) {
        long pdfSize = generated.pdfBytes().length;
        jdbcTemplate.update(
                """
                INSERT INTO documents (
                    id, user_id, title, author, language, search_config,
                    original_format, render_kind, original_key, render_key, cover_key,
                    size_bytes, page_count, status, transcript_status, extracted_text,
                    ocr_status, ocr_pages_missing_text, ocr_force, render_version,
                    sample_key, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 'pdf', 'pdf', ?, ?, ?, ?, ?, 'ready', 'none', ?, 'none', 0, FALSE, 1, ?, ?, ?)
                """,
                docId,
                userId,
                generated.title(),
                generated.author(),
                generated.language(),
                generated.searchConfig(),
                renderKey,
                renderKey,
                coverKey,
                pdfSize,
                generated.pageCount(),
                generated.extractedText(),
                generated.sampleKey(),
                Timestamp.from(now),
                Timestamp.from(now)
        );

        documentChunkService.indexSampleChunks(userId, docId, generated.searchConfig(), generated.chunks());
        documentTocService.saveToc(userId, docId, new ExamDtos.SaveDocumentTocRequest(generated.tocItems()));
        sampleGuideSeedService.seedForNewSampleDocument(userId, docId, generated, now);
    }

    public void uploadSampleAssetsToS3(
            String renderKey,
            String coverKey,
            SamplePdfGenerator.GeneratedSamplePdf generated
    ) {
        boolean uploadedPdf = false;
        try {
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(renderKey)
                            .contentType("application/pdf")
                            .build(),
                    RequestBody.fromBytes(generated.pdfBytes())
            );
            uploadedPdf = true;
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(coverKey)
                            .contentType("image/webp")
                            .build(),
                    RequestBody.fromBytes(generated.coverWebpBytes())
            );
        } catch (Exception ex) {
            if (uploadedPdf) {
                deleteS3ObjectsQuietly(List.of(renderKey), null);
            }
            log.warn("S3 upload failed for sample document: {}", ex.getClass().getSimpleName());
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "sample-storage-unavailable",
                    "Guida di esempio temporaneamente non disponibile",
                    "Impossibile preparare la guida di esempio in questo momento. Riprova tra qualche secondo."
            );
        }
    }

    private void markOnboardingCompletedJdbc(UUID userId, Instant now) {
        transactionTemplate.executeWithoutResult(status -> jdbcTemplate.update(
                "UPDATE users SET onboarding_done_at = COALESCE(onboarding_done_at, ?), updated_at = ? WHERE id = ? AND status = 'active'",
                Timestamp.from(now),
                Timestamp.from(now),
                userId
        ));
    }

    public void deleteS3ObjectsQuietly(List<String> keys, UUID docId) {
        if (keys == null || keys.isEmpty()) {
            return;
        }
        try {
            List<ObjectIdentifier> ids = keys.stream()
                    .distinct()
                    .map(k -> ObjectIdentifier.builder().key(k).build())
                    .toList();
            s3Client.deleteObjects(DeleteObjectsRequest.builder()
                    .bucket(storageProperties.bucket())
                    .delete(Delete.builder().objects(ids).quiet(true).build())
                    .build());
        } catch (Exception ex) {
            log.warn("Best-effort S3 cleanup warning for sample documentId={}: {}",
                    docId, ex.getClass().getSimpleName());
        }
    }

    private UserEntity loadActiveUser(UUID userId) {
        UserEntity user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.UNAUTHORIZED,
                        "unauthorized",
                        "Autenticazione richiesta",
                        "Sessione non valida o utente eliminato."
                ));
        if (!"active".equalsIgnoreCase(user.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "account-suspended",
                    "Account sospeso",
                    "Questo account è stato sospeso."
            );
        }
        return user;
    }

    private static ApiProblemException quotaExceededException() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "storage-quota-exceeded",
                "Spazio esaurito",
                "Hai raggiunto la quota disponibile per i documenti. Elimina un contenuto dalla libreria prima di aprire la guida di esempio."
        );
    }

    public record SampleDocumentResult(
            LibraryDtos.DocumentResponse document,
            boolean created
    ) {
    }
}
