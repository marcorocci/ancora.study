package study.ancora.admin;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import study.ancora.account.AccountService;
import study.ancora.account.SessionManager;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.billing.BillingDtos;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.billing.TrialAiBudgetService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryProperties;
import study.ancora.library.LibraryService;
import study.ancora.library.pipeline.DocumentJobWorker;
import study.ancora.library.pipeline.OcrPipelineService;
import study.ancora.mail.EmailService;
import study.ancora.media.MediaPipelineService;
import study.ancora.media.MediaTranscriptionService;
import study.ancora.storage.StorageProperties;

/**
 * Servizio di amministrazione (F-90..F-94):
 * - F-90: elenco utenti (senza contenuti privati), sospensione/riattivazione e revoca sessioni
 * - F-91: segnalazioni e cambio stato in un tocco (new, in_progress, closed)
 * - F-92: lavori falliti e Riprova
 * - F-93: richieste di rimozione (registrazione, oscuramento immediato, notifica utente, decisione finale)
 * - F-94: metriche aggregate della beta (zero contenuti utenti visibili)
 * Ogni singola mutazione viene registrata in admin_audit_log.
 */
@Service
public class AdminService {

    private static final Logger log = LoggerFactory.getLogger(AdminService.class);
    private static final Set<String> VALID_USER_STATUSES = Set.of("active", "suspended");
    private static final Set<String> VALID_FEEDBACK_STATUSES = Set.of("new", "in_progress", "closed");
    private static final Set<String> VALID_TAKEDOWN_DECISIONS = Set.of("remove", "restore");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final DocumentRepository documentRepository;
    private final LibraryService libraryService;
    private final LibraryProperties libraryProperties;
    private final StorageProperties storageProperties;
    private final S3Presigner s3Presigner;
    private final AccountService accountService;
    private final SessionManager sessionManager;
    private final EmailService emailService;
    private final BillingEntitlementService entitlementService;
    private final TrialAiBudgetService trialAiBudgetService;
    private final TransactionTemplate transactionTemplate;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public AdminService(
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            DocumentRepository documentRepository,
            LibraryService libraryService,
            LibraryProperties libraryProperties,
            StorageProperties storageProperties,
            S3Presigner s3Presigner,
            AccountService accountService,
            SessionManager sessionManager,
            EmailService emailService,
            BillingEntitlementService entitlementService,
            TrialAiBudgetService trialAiBudgetService,
            PlatformTransactionManager transactionManager,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.documentRepository = documentRepository;
        this.libraryService = libraryService;
        this.libraryProperties = libraryProperties;
        this.storageProperties = storageProperties;
        this.s3Presigner = s3Presigner;
        this.accountService = accountService;
        this.sessionManager = sessionManager;
        this.emailService = emailService;
        this.entitlementService = entitlementService;
        this.trialAiBudgetService = trialAiBudgetService;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    // =========================================================================
    // F-90: Utenti e sospensione
    // =========================================================================

    @Transactional(readOnly = true)
    public AdminDtos.AdminUsersListResponse listUsers(UUID adminId, String q, Integer limitParam) {
        requireActiveAdmin(adminId);
        int limit = limitParam == null ? 100 : Math.clamp(limitParam, 1, 250);

        StringBuilder where = new StringBuilder(" WHERE is_guest = FALSE");
        List<Object> params = new ArrayList<>();
        if (q != null && !q.isBlank()) {
            String like = "%" + q.trim().toLowerCase(Locale.ROOT) + "%";
            where.append(" AND (LOWER(email) LIKE ? OR LOWER(COALESCE(display_name, '')) LIKE ?)");
            params.add(like);
            params.add(like);
        }

        Long totalObj = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM users" + where,
                Long.class,
                params.toArray()
        );
        long totalCount = totalObj != null ? totalObj : 0L;

        List<Object> rowParams = new ArrayList<>(params);
        rowParams.add(limit);

        Instant now = Instant.now(clock);
        List<AdminDtos.AdminUserItem> items = jdbcTemplate.query(
                "SELECT id, email, display_name, role, status, plan, plan_tier, plan_expires_at, "
                        + "storage_used_bytes, video_used_bytes, email_verified_at, onboarding_done_at, "
                        + "last_active_at, created_at FROM users"
                        + where
                        + " ORDER BY created_at DESC LIMIT ?",
                (rs, rowNum) -> {
                    Instant expires = toInstant(rs.getObject("plan_expires_at", OffsetDateTime.class));
                    boolean effectivePro = "pro".equals(rs.getString("plan"))
                            && (expires == null || expires.isAfter(now));
                    return new AdminDtos.AdminUserItem(
                            rs.getObject("id", UUID.class),
                            rs.getString("email"),
                            rs.getString("display_name"),
                            rs.getString("role"),
                            rs.getString("status"),
                            effectivePro ? "pro" : "free",
                            rs.getLong("storage_used_bytes"),
                            rs.getLong("video_used_bytes"),
                            rs.getObject("email_verified_at", OffsetDateTime.class) != null,
                            rs.getObject("onboarding_done_at", OffsetDateTime.class) != null,
                            toInstant(rs.getObject("last_active_at", OffsetDateTime.class)),
                            toInstant(rs.getObject("created_at", OffsetDateTime.class)),
                            effectivePro ? rs.getString("plan_tier") : "free",
                            effectivePro ? expires : null
                    );
                },
                rowParams.toArray()
        );

        return new AdminDtos.AdminUsersListResponse(items, totalCount);
    }

    @Transactional
    public AdminDtos.AdminUserItem patchUserStatus(
            UUID adminId,
            UUID targetUserId,
            AdminDtos.PatchAdminUserRequest request
    ) {
        requireActiveAdmin(adminId);
        String nextStatus = request.status() == null ? "" : request.status().trim().toLowerCase(Locale.ROOT);
        if (!VALID_USER_STATUSES.contains(nextStatus)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-user-status",
                    "Stato utente non valido",
                    "Lo stato deve essere active oppure suspended."
            );
        }
        if (adminId.equals(targetUserId) && "suspended".equals(nextStatus)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "cannot-suspend-self",
                    "Operazione non consentita",
                    "Non puoi sospendere il tuo stesso account amministratore."
            );
        }

        UserEntity target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "user-not-found",
                        "Utente non trovato",
                        "L'account indicato non esiste."
                ));

        String previousStatus = target.getStatus();
        target.setStatus(nextStatus);
        userRepository.saveAndFlush(target);

        if ("suspended".equals(nextStatus)) {
            sessionManager.deleteAllUserSessions(targetUserId);
        }

        recordAudit(
                adminId,
                "suspended".equals(nextStatus) ? "user.suspend" : "user.reactivate",
                "user",
                targetUserId.toString(),
                Map.of("previousStatus", previousStatus, "newStatus", nextStatus)
        );
        log.info("Admin updated user status adminId={} targetUserId={} status={}", adminId, targetUserId, nextStatus);

        return toAdminUserItem(target);
    }

    /**
     * Concede o revoca il grant manuale admin_comp (beta tester, account interni) con audit obbligatorio (F-90).
     * Non tocca mai abbonamenti o Pass acquistati: questi restano gestiti esclusivamente dal Merchant of Record.
     */
    @Transactional
    public AdminDtos.AdminUserItem patchUserPlan(
            UUID adminId,
            UUID targetUserId,
            AdminDtos.PatchAdminUserPlanRequest request
    ) {
        requireActiveAdmin(adminId);
        String plan = request.plan() == null ? "" : request.plan().trim().toLowerCase(Locale.ROOT);
        BillingDtos.PlanTransition transition = switch (plan) {
            case "pro" -> entitlementService.grantAdminPlan(targetUserId, request.expiresAt(), request.note());
            case "free" -> entitlementService.revokeAdminPlan(targetUserId);
            default -> throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-plan",
                    "Piano non valido",
                    "Il piano deve essere free oppure pro."
            );
        };

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("previousPlan", transition.previousPlan());
        details.put("newPlan", transition.newPlan());
        details.put("newTier", transition.newTier());
        details.put("expiresAt", "pro".equals(plan) && request.expiresAt() != null ? request.expiresAt().toString() : "none");
        recordAudit(
                adminId,
                "pro".equals(plan) ? "user.plan_grant" : "user.plan_revoke",
                "user",
                targetUserId.toString(),
                details
        );
        log.info("Admin updated user plan adminId={} targetUserId={} plan={}", adminId, targetUserId, plan);

        UserEntity target = userRepository.findById(targetUserId).orElseThrow();
        return toAdminUserItem(target);
    }

    /**
     * Elimina definitivamente un account non amministratore (F-90, F-04):
     * - Fase 1 (transazione DB breve, zero HTTP): valida admin e protezioni (self/admin/guest),
     *   acquisisce lock in ordine gerarchico fisso (billing_subscriptions -> trial_ai_wallets -> users),
     *   imposta retention anti-abuso F-191 sul wallet trial, revoca tutte le sessioni, elimina l'utente
     *   (cascade Postgres su contenuti/note/carte/progetti/job) e scrive l'audit immutabile senza PII.
     * - Fase 2 (post-commit, fuori transazione): revoca eventuali abbonamenti ricorrenti su Paddle
     *   e svuota il prefisso S3 {@code users/{id}/}; in caso di errore S3 registra una voce di audit
     *   dedicata ({@code user.delete_s3_incomplete}) per l'intervento manuale.
     */
    public void deleteUser(UUID adminId, UUID targetUserId) {
        if (adminId.equals(targetUserId)) {
            transactionTemplate.executeWithoutResult(status -> requireActiveAdmin(adminId));
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "cannot-delete-self",
                    "Operazione non consentita",
                    "Non puoi eliminare il tuo stesso account amministratore."
            );
        }

        List<BillingEntitlementService.SubscriptionRow> cancellableSubs = transactionTemplate.execute(status -> {
            requireActiveAdmin(adminId);

            // Ordine lock gerarchico fisso: billing_subscriptions -> trial_ai_wallets -> users (zero deadlock AB-BA)
            List<BillingEntitlementService.SubscriptionRow> subs =
                    accountService.lockDependenciesForDeletion(targetUserId);

            UserEntity target = userRepository.findByIdForUpdate(targetUserId)
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.NOT_FOUND,
                            "user-not-found",
                            "Utente non trovato",
                            "L'account indicato non esiste."
                    ));

            if ("admin".equalsIgnoreCase(target.getRole())) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "cannot-delete-admin",
                        "Operazione non consentita",
                        "Non puoi eliminare un account amministratore dal pannello."
                );
            }
            if (target.isGuest()) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "cannot-delete-guest",
                        "Operazione non consentita",
                        "Le sessioni demo temporanee vengono pulite automaticamente dal sistema."
                );
            }

            Map<String, Object> details = new LinkedHashMap<>();
            details.put("previousStatus", target.getStatus());
            details.put("previousPlan", entitlementService.effectivePlan(target));
            details.put("previousTier", entitlementService.effectiveTier(target));
            details.put("storageUsedBytes", target.getStorageUsedBytes());
            details.put("videoUsedBytes", target.getVideoUsedBytes());
            details.put("hadRecurringSubscription", !subs.isEmpty());

            accountService.deleteLockedUserInTx(target);

            recordAudit(
                    adminId,
                    "user.delete",
                    "user",
                    targetUserId.toString(),
                    details
            );
            return subs;
        });

        boolean s3Cleaned = accountService.cleanupDeletedAccountExternals(targetUserId, cancellableSubs);
        if (!s3Cleaned) {
            log.warn("Admin deleted user account with incomplete S3 cleanup adminId={} targetUserId={}",
                    adminId, targetUserId);
            transactionTemplate.executeWithoutResult(status -> recordAudit(
                    adminId,
                    "user.delete_s3_incomplete",
                    "user",
                    targetUserId.toString(),
                    Map.of("s3Cleaned", false)
            ));
        }
        log.info("Admin deleted user account adminId={} targetUserId={} s3Cleaned={}",
                adminId, targetUserId, s3Cleaned);
    }

    private AdminDtos.AdminUserItem toAdminUserItem(UserEntity target) {
        boolean effectivePro = entitlementService.isEffectivePro(target);
        return new AdminDtos.AdminUserItem(
                target.getId(),
                target.getEmail(),
                target.getDisplayName(),
                target.getRole(),
                target.getStatus(),
                entitlementService.effectivePlan(target),
                target.getStorageUsedBytes(),
                target.getVideoUsedBytes(),
                target.getEmailVerifiedAt() != null,
                target.getOnboardingDoneAt() != null,
                target.getLastActiveAt(),
                target.getCreatedAt(),
                entitlementService.effectiveTier(target),
                effectivePro ? target.getPlanExpiresAt() : null
        );
    }

    // =========================================================================
    // F-91: Segnalazioni e cambio stato in un tocco
    // =========================================================================

    @Transactional(readOnly = true)
    public List<AdminDtos.FeedbackResponse> listFeedback(UUID adminId, String statusFilter) {
        requireActiveAdmin(adminId);

        StringBuilder sql = new StringBuilder("""
                SELECT id, reporter_email, category, body, screenshot_key, page, platform, status,
                       created_at, updated_at
                FROM feedback
                """);
        List<Object> params = new ArrayList<>();
        if (statusFilter != null && !statusFilter.isBlank() && !"all".equalsIgnoreCase(statusFilter)) {
            String norm = statusFilter.trim().toLowerCase(Locale.ROOT);
            if (!VALID_FEEDBACK_STATUSES.contains(norm)) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-feedback-status",
                        "Stato segnalazione non valido",
                        "Lo stato deve essere new, in_progress oppure closed."
                );
            }
            sql.append(" WHERE status = ?");
            params.add(norm);
        }
        sql.append(" ORDER BY created_at DESC LIMIT 200");

        return jdbcTemplate.query(
                sql.toString(),
                (rs, rowNum) -> new AdminDtos.FeedbackResponse(
                        rs.getObject("id", UUID.class),
                        rs.getString("reporter_email"),
                        rs.getString("category"),
                        rs.getString("body"),
                        rs.getString("screenshot_key") != null,
                        rs.getString("page"),
                        rs.getString("platform"),
                        rs.getString("status"),
                        toInstant(rs.getObject("created_at", OffsetDateTime.class)),
                        toInstant(rs.getObject("updated_at", OffsetDateTime.class))
                ),
                params.toArray()
        );
    }

    @Transactional
    public AdminDtos.FeedbackResponse patchFeedback(
            UUID adminId,
            UUID feedbackId,
            AdminDtos.PatchFeedbackRequest request
    ) {
        requireActiveAdmin(adminId);

        List<Map<String, Object>> existingRows = jdbcTemplate.queryForList(
                "SELECT status, category FROM feedback WHERE id = ?",
                feedbackId
        );
        if (existingRows.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "feedback-not-found",
                    "Segnalazione non trovata",
                    "La segnalazione indicata non esiste."
            );
        }

        String currentStatus = (String) existingRows.getFirst().get("status");
        String currentCategory = (String) existingRows.getFirst().get("category");

        String nextStatus = currentStatus;
        if (request.status() != null && !request.status().isBlank()) {
            nextStatus = request.status().trim().toLowerCase(Locale.ROOT);
            if (!VALID_FEEDBACK_STATUSES.contains(nextStatus)) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-feedback-status",
                        "Stato segnalazione non valido",
                        "Lo stato deve essere new, in_progress oppure closed."
                );
            }
        }

        String nextCategory = currentCategory;
        if (request.category() != null && !request.category().isBlank()) {
            nextCategory = FeedbackService.normalizeCategory(request.category());
        }

        Instant now = Instant.now(clock);
        jdbcTemplate.update(
                "UPDATE feedback SET status = ?, category = ?, updated_at = ? WHERE id = ?",
                nextStatus,
                nextCategory,
                Timestamp.from(now),
                feedbackId
        );

        recordAudit(
                adminId,
                "feedback.status_change",
                "feedback",
                feedbackId.toString(),
                Map.of("previousStatus", currentStatus, "newStatus", nextStatus, "category", nextCategory)
        );

        return jdbcTemplate.queryForObject(
                """
                SELECT id, reporter_email, category, body, screenshot_key, page, platform, status,
                       created_at, updated_at
                FROM feedback
                WHERE id = ?
                """,
                (rs, rowNum) -> new AdminDtos.FeedbackResponse(
                        rs.getObject("id", UUID.class),
                        rs.getString("reporter_email"),
                        rs.getString("category"),
                        rs.getString("body"),
                        rs.getString("screenshot_key") != null,
                        rs.getString("page"),
                        rs.getString("platform"),
                        rs.getString("status"),
                        toInstant(rs.getObject("created_at", OffsetDateTime.class)),
                        toInstant(rs.getObject("updated_at", OffsetDateTime.class))
                ),
                feedbackId
        );
    }

    @Transactional
    public AdminDtos.SignedScreenshotResponse resolveFeedbackScreenshotUrl(UUID adminId, UUID feedbackId) {
        requireActiveAdmin(adminId);
        List<String> keys = jdbcTemplate.queryForList(
                "SELECT screenshot_key FROM feedback WHERE id = ?",
                String.class,
                feedbackId
        );
        if (keys.isEmpty() || keys.getFirst() == null || keys.getFirst().isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "screenshot-not-found",
                    "Screenshot non presente",
                    "Questa segnalazione non contiene uno screenshot allegato."
            );
        }

        Instant now = Instant.now(clock);
        String url = s3Presigner.presignGetObject(GetObjectPresignRequest.builder()
                        .signatureDuration(libraryProperties.signedUrlTtl())
                        .getObjectRequest(GetObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(keys.getFirst())
                                .build())
                        .build())
                .url()
                .toString();

        recordAudit(
                adminId,
                "feedback.view_screenshot",
                "feedback",
                feedbackId.toString(),
                Map.of()
        );
        return new AdminDtos.SignedScreenshotResponse(url, now.plus(libraryProperties.signedUrlTtl()));
    }

    // =========================================================================
    // F-92: Lavori falliti e Riprova (senza esporre titoli/testi privati, F-94)
    // =========================================================================

    @Transactional(readOnly = true)
    public AdminDtos.AdminJobsListResponse listJobs(UUID adminId, String statusFilter) {
        requireActiveAdmin(adminId);
        String status = (statusFilter == null || statusFilter.isBlank())
                ? "failed"
                : statusFilter.trim().toLowerCase(Locale.ROOT);

        List<AdminDtos.AdminJobItem> items = jdbcTemplate.query(
                """
                SELECT j.id, j.type, j.document_id, d.original_format,
                       j.status, j.attempts, j.max_attempts, j.error,
                       j.created_at, j.updated_at
                FROM jobs j
                LEFT JOIN documents d ON d.id = j.document_id
                WHERE j.status = ?
                ORDER BY j.updated_at DESC
                LIMIT 200
                """,
                (rs, rowNum) -> new AdminDtos.AdminJobItem(
                        rs.getObject("id", UUID.class),
                        rs.getString("type"),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("original_format"),
                        rs.getString("status"),
                        rs.getInt("attempts"),
                        rs.getInt("max_attempts"),
                        rs.getString("error"),
                        toInstant(rs.getObject("created_at", OffsetDateTime.class)),
                        toInstant(rs.getObject("updated_at", OffsetDateTime.class))
                ),
                status
        );
        return new AdminDtos.AdminJobsListResponse(items);
    }

    @Transactional
    public AdminDtos.AdminJobItem retryJob(UUID adminId, UUID jobId) {
        requireActiveAdmin(adminId);

        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT id, type, document_id, status FROM jobs WHERE id = ?",
                jobId
        );
        if (rows.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "job-not-found",
                    "Lavoro non trovato",
                    "Il lavoro indicato non esiste nella coda."
            );
        }

        Map<String, Object> row = rows.getFirst();
        String jobType = (String) row.get("type");
        UUID docId = (UUID) row.get("document_id");
        Instant now = Instant.now(clock);

        jdbcTemplate.update(
                """
                UPDATE jobs
                SET status = 'queued',
                    attempts = 0,
                    run_after = ?,
                    locked_at = NULL,
                    error = NULL,
                    updated_at = ?
                WHERE id = ?
                """,
                Timestamp.from(now),
                Timestamp.from(now),
                jobId
        );

        if (docId != null) {
            if (DocumentJobWorker.JOB_TYPE_PROCESS_DOCUMENT.equals(jobType)
                    || MediaPipelineService.JOB_TYPE_PROCESS_MEDIA.equals(jobType)) {
                jdbcTemplate.update(
                        "UPDATE documents SET status = 'processing', error = NULL WHERE id = ?",
                        docId
                );
            } else if (MediaTranscriptionService.JOB_TYPE_TRANSCRIBE_MEDIA.equals(jobType)) {
                jdbcTemplate.update(
                        "UPDATE documents SET transcript_status = 'pending', error = NULL WHERE id = ?",
                        docId
                );
            } else if (OcrPipelineService.JOB_TYPE_OCR_DOCUMENT.equals(jobType)) {
                jdbcTemplate.update(
                        "UPDATE documents SET ocr_status = 'queued', ocr_pages_done = 0, ocr_cancel_requested = FALSE, ocr_error = NULL WHERE id = ?",
                        docId
                );
            }
        }

        recordAudit(
                adminId,
                "job.retry",
                "job",
                jobId.toString(),
                Map.of("jobType", jobType != null ? jobType : "unknown")
        );

        return jdbcTemplate.queryForObject(
                """
                SELECT j.id, j.type, j.document_id, d.original_format,
                       j.status, j.attempts, j.max_attempts, j.error,
                       j.created_at, j.updated_at
                FROM jobs j
                LEFT JOIN documents d ON d.id = j.document_id
                WHERE j.id = ?
                """,
                (rs, rowNum) -> new AdminDtos.AdminJobItem(
                        rs.getObject("id", UUID.class),
                        rs.getString("type"),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("original_format"),
                        rs.getString("status"),
                        rs.getInt("attempts"),
                        rs.getInt("max_attempts"),
                        rs.getString("error"),
                        toInstant(rs.getObject("created_at", OffsetDateTime.class)),
                        toInstant(rs.getObject("updated_at", OffsetDateTime.class))
                ),
                jobId
        );
    }

    // =========================================================================
    // F-93: Richieste di rimozione con tutti i passaggi tracciati con data
    // =========================================================================

    @Transactional(readOnly = true)
    public AdminDtos.TakedownsListResponse listTakedowns(UUID adminId) {
        requireActiveAdmin(adminId);
        List<AdminDtos.TakedownResponse> items = jdbcTemplate.query(
                """
                SELECT id, document_id, target_user_id, reporter_email, reason, status,
                       decision, decision_note, content_hidden_at, user_notified_at,
                       created_at, closed_at
                FROM takedown_requests
                ORDER BY created_at DESC
                LIMIT 200
                """,
                (rs, rowNum) -> mapTakedownRow(rs)
        );
        return new AdminDtos.TakedownsListResponse(items);
    }

    @Transactional
    public AdminDtos.TakedownResponse createTakedown(
            UUID adminId,
            AdminDtos.CreateTakedownRequest request
    ) {
        requireActiveAdmin(adminId);

        DocumentEntity doc = documentRepository.findById(request.documentId())
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Contenuto non trovato",
                        "Il documento segnalato non esiste."
                ));

        if (doc.getSampleKey() != null && !doc.getSampleKey().isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "sample-takedown-not-allowed",
                    "Operazione non consentita sulla guida di esempio",
                    "La guida di esempio integrata in Ancora non può essere oggetto di una richiesta di rimozione."
            );
        }

        Instant now = Instant.now(clock);
        if (doc.getHiddenAt() == null) {
            doc.setHiddenAt(now);
            documentRepository.saveAndFlush(doc);
        }

        boolean notifyImmediately = request.notifyUser() == null || request.notifyUser();
        Instant notifiedAt = notifyImmediately ? now : null;
        String status = notifyImmediately ? "notified" : "open";

        UUID takedownId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO takedown_requests (
                    id, document_id, target_user_id, reporter_email, reason, status,
                    content_hidden_at, user_notified_at, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                takedownId,
                doc.getId(),
                doc.getUserId(),
                request.reporterEmail().trim(),
                request.reason().trim(),
                status,
                Timestamp.from(doc.getHiddenAt()),
                notifiedAt != null ? Timestamp.from(notifiedAt) : null,
                Timestamp.from(now),
                Timestamp.from(now)
        );

        recordAudit(
                adminId,
                "takedown.register",
                "takedown",
                takedownId.toString(),
                Map.of(
                        "documentId", doc.getId().toString(),
                        "hiddenAt", doc.getHiddenAt().toString(),
                        "notifiedImmediately", notifyImmediately
                )
        );

        if (notifyImmediately) {
            notifyOwnerAboutTakedown(doc.getUserId(), request.reason().trim());
            recordAudit(
                    adminId,
                    "takedown.notify_user",
                    "takedown",
                    takedownId.toString(),
                    Map.of("notifiedAt", now.toString())
            );
        }

        return getTakedownById(takedownId);
    }

    @Transactional
    public AdminDtos.TakedownResponse updateTakedown(
            UUID adminId,
            UUID takedownId,
            AdminDtos.PatchTakedownRequest request
    ) {
        requireActiveAdmin(adminId);

        AdminDtos.TakedownResponse current = getTakedownById(takedownId);
        if (current.closedAt() != null) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "takedown-already-closed",
                    "Richiesta già chiusa",
                    "Questa richiesta di rimozione ha già una decisione finale registrata."
            );
        }

        Instant now = Instant.now(clock);

        if (Boolean.TRUE.equals(request.notifyUser()) && current.userNotifiedAt() == null) {
            jdbcTemplate.update(
                    """
                    UPDATE takedown_requests
                    SET user_notified_at = ?, status = 'notified', updated_at = ?
                    WHERE id = ?
                    """,
                    Timestamp.from(now),
                    Timestamp.from(now),
                    takedownId
            );
            if (current.targetUserId() != null) {
                notifyOwnerAboutTakedown(current.targetUserId(), current.reason());
            }
            recordAudit(
                    adminId,
                    "takedown.notify_user",
                    "takedown",
                    takedownId.toString(),
                    Map.of("notifiedAt", now.toString())
            );
            current = getTakedownById(takedownId);
        }

        if (request.decision() != null && !request.decision().isBlank()) {
            String decision = request.decision().trim().toLowerCase(Locale.ROOT);
            if (!VALID_TAKEDOWN_DECISIONS.contains(decision)) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-takedown-decision",
                        "Decisione non valida",
                        "La decisione finale deve essere remove oppure restore."
                );
            }

            boolean removeContent = "remove".equals(decision);
            String nextStatus = removeContent ? "removed" : "restored";
            Instant effectiveNotifiedAt = current.userNotifiedAt() != null ? current.userNotifiedAt() : now;
            String note = request.decisionNote() != null && !request.decisionNote().isBlank()
                    ? request.decisionNote().trim()
                    : null;

            if (current.documentId() != null) {
                DocumentEntity doc = documentRepository.findById(current.documentId()).orElse(null);
                if (doc != null) {
                    if (removeContent) {
                        libraryService.purgeDocumentByAdmin(doc);
                    } else {
                        doc.setHiddenAt(null);
                        documentRepository.saveAndFlush(doc);
                    }
                }
            }

            jdbcTemplate.update(
                    """
                    UPDATE takedown_requests
                    SET status = ?,
                        decision = ?,
                        decision_note = ?,
                        user_notified_at = ?,
                        closed_at = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    nextStatus,
                    decision,
                    note,
                    Timestamp.from(effectiveNotifiedAt),
                    Timestamp.from(now),
                    Timestamp.from(now),
                    takedownId
            );

            if (current.targetUserId() != null) {
                notifyOwnerAboutDecision(current.targetUserId(), removeContent, note);
            }

            recordAudit(
                    adminId,
                    removeContent ? "takedown.decide_remove" : "takedown.decide_restore",
                    "takedown",
                    takedownId.toString(),
                    Map.of("decision", decision, "closedAt", now.toString())
            );
        }

        return getTakedownById(takedownId);
    }

    // =========================================================================
    // F-94 & F-90: Metriche aggregate della beta e Registro di audit
    // =========================================================================

    @Transactional(readOnly = true)
    public AdminDtos.BetaMetricsResponse getBetaMetrics(UUID adminId) {
        requireActiveAdmin(adminId);
        Instant now = Instant.now(clock);
        Timestamp sevenDaysAgo = Timestamp.from(now.minus(Duration.ofDays(7)));

        long totalUsers = queryLong("SELECT COUNT(*) FROM users WHERE is_guest = FALSE");
        long activeLast7d = queryLong(
                "SELECT COUNT(*) FROM users WHERE is_guest = FALSE AND last_active_at >= ?",
                sevenDaysAgo
        );

        long cohort7dTotal = queryLong(
                "SELECT COUNT(*) FROM users WHERE is_guest = FALSE AND created_at <= ?",
                sevenDaysAgo
        );
        long cohort7dRetained = queryLong(
                "SELECT COUNT(*) FROM users WHERE is_guest = FALSE AND created_at <= ? AND last_active_at >= created_at + INTERVAL '7 days'",
                sevenDaysAgo
        );
        double retention7dPercent = cohort7dTotal > 0
                ? roundOneDecimal((cohort7dRetained * 100.0) / cohort7dTotal)
                : (totalUsers > 0 ? roundOneDecimal((activeLast7d * 100.0) / totalUsers) : 0.0);

        long reviewsLast7d = queryLong(
                """
                SELECT COUNT(*)
                FROM review_logs r
                JOIN users u ON u.id = r.user_id AND u.is_guest = FALSE
                WHERE r.reviewed_at >= ?
                """,
                sevenDaysAgo
        );
        long reviewActiveUsers7d = queryLong(
                """
                SELECT COUNT(DISTINCT r.user_id)
                FROM review_logs r
                JOIN users u ON u.id = r.user_id AND u.is_guest = FALSE
                WHERE r.reviewed_at >= ?
                """,
                sevenDaysAgo
        );
        double dailyReviewsPerActiveUser = reviewActiveUsers7d > 0
                ? roundOneDecimal(reviewsLast7d / (reviewActiveUsers7d * 7.0))
                : 0.0;

        long readyDocuments = queryLong(
                """
                SELECT COUNT(*)
                FROM documents d
                JOIN users u ON u.id = d.user_id AND u.is_guest = FALSE
                WHERE d.status = 'ready' AND d.hidden_at IS NULL AND d.sample_key IS NULL
                """
        );
        long docsWithHighlight = queryLong(
                """
                SELECT COUNT(DISTINCT d.id)
                FROM documents d
                JOIN users u ON u.id = d.user_id AND u.is_guest = FALSE
                JOIN highlights h ON h.document_id = d.id AND h.deleted_at IS NULL
                WHERE d.status = 'ready' AND d.hidden_at IS NULL AND d.sample_key IS NULL
                """
        );
        double documentsWithHighlightPercent = readyDocuments > 0
                ? roundOneDecimal((docsWithHighlight * 100.0) / readyDocuments)
                : 0.0;

        long onboardedUsers = queryLong(
                "SELECT COUNT(*) FROM users WHERE is_guest = FALSE AND onboarding_done_at IS NOT NULL"
        );
        double onboardingCompletedPercent = totalUsers > 0
                ? roundOneDecimal((onboardedUsers * 100.0) / totalUsers)
                : 0.0;

        long totalDocs = queryLong(
                """
                SELECT COUNT(*)
                FROM documents d
                JOIN users u ON u.id = d.user_id AND u.is_guest = FALSE
                WHERE d.sample_key IS NULL
                """
        );
        long failedDocs = queryLong(
                """
                SELECT COUNT(*)
                FROM documents d
                JOIN users u ON u.id = d.user_id AND u.is_guest = FALSE
                WHERE d.status = 'failed' AND d.sample_key IS NULL
                """
        );
        double failedProcessingPercent = totalDocs > 0
                ? roundOneDecimal((failedDocs * 100.0) / totalDocs)
                : 0.0;

        long openBlockingFeedback = queryLong(
                "SELECT COUNT(*) FROM feedback WHERE category = 'blocking' AND status <> 'closed'"
        );
        long openFeedback = queryLong("SELECT COUNT(*) FROM feedback WHERE status <> 'closed'");
        long failedJobs = queryLong("SELECT COUNT(*) FROM jobs WHERE status = 'failed'");
        long openTakedowns = queryLong("SELECT COUNT(*) FROM takedown_requests WHERE closed_at IS NULL");

        // Fase 15: solo totali aggregati del Piano Pro, zero contenuti privati (F-94)
        Timestamp nowTs = Timestamp.from(now);
        long proUsers = queryLong(
                "SELECT COUNT(*) FROM users WHERE is_guest = FALSE AND plan = 'pro' AND (plan_expires_at IS NULL OR plan_expires_at > ?)",
                nowTs
        );
        long sessionPassUsers = queryLong(
                """
                SELECT COUNT(DISTINCT user_id) FROM billing_subscriptions
                WHERE plan_tier = 'session_pass_90d' AND status = 'active'
                  AND current_period_start <= ? AND current_period_end > ?
                """,
                nowTs,
                nowTs
        );
        long proAiSpendMicros = queryLong(
                "SELECT COALESCE(SUM(estimated_cost_micros), 0) FROM ai_requests WHERE billing_source = 'pro_included' AND created_at >= ?",
                Timestamp.from(now.minus(Duration.ofDays(30)))
        );
        double monthlyProAiSpendUsd = Math.round(proAiSpendMicros / 10_000.0) / 100.0;

        // Fase 19: metriche aggregate crediti AI di prova (separate dal Pro, zero contenuti privati F-94/F-193)
        long trialUsersCount = trialAiBudgetService.trialUsersCount();
        double todayTrialAiSpendUsd = Math.round(trialAiBudgetService.todayTrialAiSpendMicros() / 10_000.0) / 100.0;
        double monthlyTrialAiSpendUsd = Math.round(trialAiBudgetService.monthlyTrialAiSpendMicros() / 10_000.0) / 100.0;

        // P0 Beta chiusa (F-95): funnel di attivazione aggregato 30 gg (solo role = 'user' AND is_guest = FALSE)
        AdminDtos.ActivationFunnelDto activationFunnel = computeActivationFunnel(now);

        // Sandbox ospite 1-clic (F-67, ADR 0016): contatori aggregati separati zero-PII
        long guestDemoActiveCount = queryLong(
                "SELECT COUNT(*) FROM users WHERE is_guest = TRUE AND guest_expires_at > ?",
                nowTs
        );
        Date thirtyDaysAgoUtc = Date.valueOf(LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(29));
        long guestDemoLaunchesLast30d = queryLong(
                "SELECT COALESCE(SUM(sessions_created), 0) FROM guest_demo_daily_stats WHERE day >= ?",
                thirtyDaysAgoUtc
        );
        long guestDemoEngagedLast30d = queryLong(
                "SELECT COALESCE(SUM(sessions_engaged), 0) FROM guest_demo_daily_stats WHERE day >= ?",
                thirtyDaysAgoUtc
        );

        return new AdminDtos.BetaMetricsResponse(
                totalUsers,
                activeLast7d,
                retention7dPercent,
                dailyReviewsPerActiveUser,
                documentsWithHighlightPercent,
                onboardingCompletedPercent,
                failedProcessingPercent,
                openBlockingFeedback,
                openFeedback,
                failedJobs,
                openTakedowns,
                proUsers,
                sessionPassUsers,
                monthlyProAiSpendUsd,
                trialUsersCount,
                todayTrialAiSpendUsd,
                monthlyTrialAiSpendUsd,
                activationFunnel,
                guestDemoActiveCount,
                guestDemoLaunchesLast30d,
                guestDemoEngagedLast30d
        );
    }

    private AdminDtos.ActivationFunnelDto computeActivationFunnel(Instant now) {
        final int windowDays = 30;
        Timestamp windowStart = Timestamp.from(now.minus(Duration.ofDays(windowDays)));
        Timestamp mature48hCutoff = Timestamp.from(now.minus(Duration.ofHours(48)));
        Timestamp mature7dCutoff = Timestamp.from(now.minus(Duration.ofDays(7)));

        long registered = queryLong(
                "SELECT COUNT(*) FROM users u WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?",
                windowStart
        );
        long emailVerified = queryLong(
                "SELECT COUNT(*) FROM users u WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ? AND u.email_verified_at IS NOT NULL",
                windowStart
        );
        // Funnel principale sui contenuti propri dell'utente (sample_key IS NULL) per monotonia (ADR 0014)
        long firstDocument = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (SELECT 1 FROM documents d WHERE d.user_id = u.id AND d.sample_key IS NULL)
                """,
                windowStart
        );
        // Include anche righe soft-deleted (deleted_at IS NOT NULL): l'azione di studio è avvenuta (ADR 0013)
        long firstHighlight = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (
                      SELECT 1 FROM highlights h
                      JOIN documents d ON d.id = h.document_id
                      WHERE h.user_id = u.id AND d.sample_key IS NULL
                  )
                """,
                windowStart
        );
        long firstCard = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (
                      SELECT 1 FROM cards c
                      JOIN documents d ON d.id = c.document_id
                      WHERE c.user_id = u.id AND d.sample_key IS NULL
                  )
                """,
                windowStart
        );
        long firstReview = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (
                      SELECT 1 FROM review_logs r
                      JOIN cards c ON c.id = r.card_id
                      JOIN documents d ON d.id = c.document_id
                      WHERE r.user_id = u.id AND d.sample_key IS NULL
                  )
                """,
                windowStart
        );

        long mature48h = queryLong(
                "SELECT COUNT(*) FROM users u WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ? AND u.created_at <= ?",
                windowStart,
                mature48hCutoff
        );
        long activated48h = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user'
                  AND u.is_guest = FALSE
                  AND u.created_at >= ?
                  AND u.created_at <= ?
                  AND EXISTS (
                      SELECT 1 FROM documents d
                      WHERE d.user_id = u.id
                        AND d.sample_key IS NULL
                        AND d.created_at <= u.created_at + INTERVAL '48 hours'
                  )
                  AND (
                      EXISTS (
                          SELECT 1 FROM highlights h
                          JOIN documents d ON d.id = h.document_id
                          WHERE h.user_id = u.id
                            AND d.sample_key IS NULL
                            AND h.created_at <= u.created_at + INTERVAL '48 hours'
                      )
                      OR EXISTS (
                          SELECT 1 FROM cards c
                          JOIN documents d ON d.id = c.document_id
                          WHERE c.user_id = u.id
                            AND d.sample_key IS NULL
                            AND c.created_at <= u.created_at + INTERVAL '48 hours'
                      )
                  )
                """,
                windowStart,
                mature48hCutoff
        );
        double activation48hPercent = mature48h > 0
                ? roundOneDecimal((activated48h * 100.0) / mature48h)
                : 0.0;

        long mature7d = queryLong(
                "SELECT COUNT(*) FROM users u WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ? AND u.created_at <= ?",
                windowStart,
                mature7dCutoff
        );
        long retained7d = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user'
                  AND u.is_guest = FALSE
                  AND u.created_at >= ?
                  AND u.created_at <= ?
                  AND u.last_active_at >= u.created_at + INTERVAL '7 days'
                """,
                windowStart,
                mature7dCutoff
        );
        double retention7dPercent = mature7d > 0
                ? roundOneDecimal((retained7d * 100.0) / mature7d)
                : 0.0;

        // Percorso separato «Guida di esempio» (ADR 0014 / ADR 0016): esclude righe pre-popolate (is_sample_seed = TRUE)
        // e conteggia come interazione reale anche il ripasso (review_logs) delle carte della guida.
        long sampleDocument = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (SELECT 1 FROM documents d WHERE d.user_id = u.id AND d.sample_key IS NOT NULL)
                """,
                windowStart
        );
        long sampleEngaged = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (SELECT 1 FROM documents d WHERE d.user_id = u.id AND d.sample_key IS NOT NULL)
                  AND (
                      EXISTS (
                          SELECT 1 FROM highlights h
                          JOIN documents d ON d.id = h.document_id
                          WHERE h.user_id = u.id AND d.sample_key IS NOT NULL AND h.is_sample_seed = FALSE
                      )
                      OR EXISTS (
                          SELECT 1 FROM cards c
                          JOIN documents d ON d.id = c.document_id
                          WHERE c.user_id = u.id AND d.sample_key IS NOT NULL AND c.is_sample_seed = FALSE
                      )
                      OR EXISTS (
                          SELECT 1 FROM review_logs r
                          JOIN cards c ON c.id = r.card_id
                          JOIN documents d ON d.id = c.document_id
                          WHERE r.user_id = u.id AND d.sample_key IS NOT NULL
                      )
                  )
                """,
                windowStart
        );
        long sampleToOwnDocument = queryLong(
                """
                SELECT COUNT(*) FROM users u
                WHERE u.role = 'user' AND u.is_guest = FALSE AND u.created_at >= ?
                  AND EXISTS (SELECT 1 FROM documents d WHERE d.user_id = u.id AND d.sample_key IS NOT NULL)
                  AND EXISTS (SELECT 1 FROM documents d WHERE d.user_id = u.id AND d.sample_key IS NULL)
                """,
                windowStart
        );

        return new AdminDtos.ActivationFunnelDto(
                windowDays,
                registered,
                emailVerified,
                firstDocument,
                firstHighlight,
                firstCard,
                firstReview,
                mature48h,
                activated48h,
                activation48hPercent,
                mature7d,
                retained7d,
                retention7dPercent,
                sampleDocument,
                sampleEngaged,
                sampleToOwnDocument
        );
    }

    @Transactional(readOnly = true)
    public AdminDtos.AuditLogListResponse listAuditLog(UUID adminId, Integer limitParam) {
        requireActiveAdmin(adminId);
        int limit = limitParam == null ? 100 : Math.clamp(limitParam, 1, 250);

        List<AdminDtos.AuditLogItem> items = jdbcTemplate.query(
                """
                SELECT a.id, a.admin_id, u.email AS admin_email, a.action, a.target_type,
                       a.target_id, a.details::text AS details_json, a.created_at
                FROM admin_audit_log a
                LEFT JOIN users u ON u.id = a.admin_id
                ORDER BY a.created_at DESC
                LIMIT ?
                """,
                (rs, rowNum) -> new AdminDtos.AuditLogItem(
                        rs.getObject("id", UUID.class),
                        rs.getObject("admin_id", UUID.class),
                        rs.getString("admin_email"),
                        rs.getString("action"),
                        rs.getString("target_type"),
                        rs.getString("target_id"),
                        parseJsonMap(rs.getString("details_json")),
                        toInstant(rs.getObject("created_at", OffsetDateTime.class))
                ),
                limit
        );
        return new AdminDtos.AuditLogListResponse(items);
    }

    // =========================================================================
    // Helper interni
    // =========================================================================

    private UserEntity requireActiveAdmin(UUID adminId) {
        return userRepository.findById(adminId)
                .filter(u -> "active".equalsIgnoreCase(u.getStatus()) && "admin".equalsIgnoreCase(u.getRole()))
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.FORBIDDEN,
                        "admin-required",
                        "Accesso riservato",
                        "Questa sezione è visibile esclusivamente agli amministratori."
                ));
    }

    private void recordAudit(
            UUID adminId,
            String action,
            String targetType,
            String targetId,
            Map<String, Object> details
    ) {
        String detailsJson = "{}";
        try {
            detailsJson = objectMapper.writeValueAsString(details != null ? details : Map.of());
        } catch (Exception ignored) {
        }
        jdbcTemplate.update(
                """
                INSERT INTO admin_audit_log (id, admin_id, action, target_type, target_id, details, created_at)
                VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)
                """,
                UUID.randomUUID(),
                adminId,
                action,
                targetType,
                targetId,
                detailsJson,
                Timestamp.from(Instant.now(clock))
        );
    }

    private AdminDtos.TakedownResponse getTakedownById(UUID id) {
        List<AdminDtos.TakedownResponse> rows = jdbcTemplate.query(
                """
                SELECT id, document_id, target_user_id, reporter_email, reason, status,
                       decision, decision_note, content_hidden_at, user_notified_at,
                       created_at, closed_at
                FROM takedown_requests
                WHERE id = ?
                """,
                (rs, rowNum) -> mapTakedownRow(rs),
                id
        );
        if (rows.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "takedown-not-found",
                    "Richiesta di rimozione non trovata",
                    "La richiesta di rimozione indicata non esiste."
            );
        }
        return rows.getFirst();
    }

    private static AdminDtos.TakedownResponse mapTakedownRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new AdminDtos.TakedownResponse(
                rs.getObject("id", UUID.class),
                rs.getObject("document_id", UUID.class),
                rs.getObject("target_user_id", UUID.class),
                rs.getString("reporter_email"),
                rs.getString("reason"),
                rs.getString("status"),
                rs.getString("decision"),
                rs.getString("decision_note"),
                toInstant(rs.getObject("content_hidden_at", OffsetDateTime.class)),
                toInstant(rs.getObject("user_notified_at", OffsetDateTime.class)),
                toInstant(rs.getObject("created_at", OffsetDateTime.class)),
                toInstant(rs.getObject("closed_at", OffsetDateTime.class))
        );
    }

    private void notifyOwnerAboutTakedown(UUID targetUserId, String reason) {
        UserEntity owner = userRepository.findById(targetUserId).orElse(null);
        if (owner == null) {
            return;
        }
        try {
            emailService.sendTakedownNoticeEmail(owner.getEmail(), owner.getLocale(), reason);
        } catch (Exception ex) {
            log.warn("Takedown notice email failed for userId={}: {}", targetUserId, ex.getClass().getSimpleName());
        }
    }

    private void notifyOwnerAboutDecision(UUID targetUserId, boolean removed, String decisionNote) {
        UserEntity owner = userRepository.findById(targetUserId).orElse(null);
        if (owner == null) {
            return;
        }
        try {
            emailService.sendTakedownDecisionEmail(owner.getEmail(), owner.getLocale(), removed, decisionNote);
        } catch (Exception ex) {
            log.warn("Takedown decision email failed for userId={}: {}", targetUserId, ex.getClass().getSimpleName());
        }
    }

    private long queryLong(String sql, Object... args) {
        Long val = jdbcTemplate.queryForObject(sql, Long.class, args);
        return val != null ? val : 0L;
    }

    private Map<String, Object> parseJsonMap(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(json, MAP_TYPE);
        } catch (Exception ex) {
            return new LinkedHashMap<>();
        }
    }

    private static Instant toInstant(OffsetDateTime odt) {
        return odt != null ? odt.toInstant() : null;
    }

    private static double roundOneDecimal(double val) {
        return Math.round(val * 10.0) / 10.0;
    }
}
