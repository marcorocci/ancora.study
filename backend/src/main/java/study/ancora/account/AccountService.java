package study.ancora.account;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.Delete;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import study.ancora.ai.AiKeyAndUsageService;
import study.ancora.ai.StudioAiService;
import study.ancora.annotations.AnnotationService;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.billing.BillingPlans;
import study.ancora.billing.ProAiBudgetService;
import study.ancora.billing.TrialAiBudgetService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.exam.DocumentTocService;
import study.ancora.exam.ExamService;
import study.ancora.projects.ProjectService;
import study.ancora.storage.StorageProperties;
import study.ancora.study.CardService;

/**
 * Gestione profilo utente, impostazioni, esportazione archivio ZIP (F-05)
 * ed eliminazione completa dell'account su DB e storage S3 (F-04).
 */
@Service
public class AccountService {

    private static final Logger log = LoggerFactory.getLogger(AccountService.class);
    private static final Duration ACTIVITY_REFRESH_INTERVAL = Duration.ofHours(1);

    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final OAuthAccountRepository oauthRepository;
    private final SessionManager sessionManager;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final AnnotationService annotationService;
    private final AiKeyAndUsageService aiKeyAndUsageService;
    private final StudioAiService studioAiService;
    private final ProjectService projectService;
    private final CardService cardService;
    private final ExamService examService;
    private final DocumentTocService documentTocService;
    private final BillingEntitlementService entitlementService;
    private final ProAiBudgetService proAiBudgetService;
    private final TrialAiBudgetService trialAiBudgetService;
    private final GuestGuard guestGuard;
    private final TransactionTemplate transactionTemplate;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public AccountService(
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            OAuthAccountRepository oauthRepository,
            SessionManager sessionManager,
            S3Client s3Client,
            StorageProperties storageProperties,
            AnnotationService annotationService,
            AiKeyAndUsageService aiKeyAndUsageService,
            StudioAiService studioAiService,
            ProjectService projectService,
            CardService cardService,
            ExamService examService,
            DocumentTocService documentTocService,
            BillingEntitlementService entitlementService,
            ProAiBudgetService proAiBudgetService,
            TrialAiBudgetService trialAiBudgetService,
            GuestGuard guestGuard,
            PlatformTransactionManager transactionManager,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.oauthRepository = oauthRepository;
        this.sessionManager = sessionManager;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.annotationService = annotationService;
        this.aiKeyAndUsageService = aiKeyAndUsageService;
        this.studioAiService = studioAiService;
        this.projectService = projectService;
        this.cardService = cardService;
        this.examService = examService;
        this.documentTocService = documentTocService;
        this.entitlementService = entitlementService;
        this.proAiBudgetService = proAiBudgetService;
        this.trialAiBudgetService = trialAiBudgetService;
        this.guestGuard = guestGuard;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional
    public AccountDtos.MeResponse getMe(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        Instant now = Instant.now(clock);

        if (user.getLastActiveAt() == null
                || Duration.between(user.getLastActiveAt(), now).compareTo(ACTIVITY_REFRESH_INTERVAL) >= 0
                || user.getInactivityWarnedAt() != null) {
            user.setLastActiveAt(now);
            user.setInactivityWarnedAt(null);
            user.setInactivityFilesPurgedAt(null);
            userRepository.save(user);
        }

        boolean isPro = entitlementService.isEffectivePro(user);
        OAuthAccountEntity googleOAuth = oauthRepository.findBestYouTubeGoogleAccount(userId).orElse(null);
        boolean googleLinked = oauthRepository.findAllByUserIdAndProviderOrderByUpdatedAtDesc(userId, "google")
                .stream()
                .anyMatch(row -> !SocialAccountLinker.isYouTubePlaceholderSubject(row.getSubject()));
        boolean githubLinked = oauthRepository.existsByUserIdAndProvider(userId, "github");
        boolean youtubeLinked = googleOAuth != null
                && googleOAuth.getScopes() != null
                && googleOAuth.getScopes().contains("youtube")
                && googleOAuth.getRefreshTokenCiphertext() != null;

        return new AccountDtos.MeResponse(
                user.getId(),
                user.getEmail(),
                user.getDisplayName(),
                user.getEmailVerifiedAt() != null,
                user.getLocale(),
                user.getRole(),
                entitlementService.effectivePlan(user),
                user.getStorageUsedBytes(),
                user.isGuest() ? 0L : entitlementService.docsQuotaBytes(user),
                user.getVideoUsedBytes(),
                user.isGuest() ? 0L : entitlementService.videoQuotaBytes(user),
                user.getOnboardingDoneAt() != null,
                googleLinked,
                githubLinked,
                youtubeLinked,
                youtubeLinked ? googleOAuth.getYoutubeChannelTitle() : null,
                user.getTranscriptionConsentAt() != null,
                user.getCreatedAt(),
                entitlementService.effectiveTier(user),
                isPro ? user.getPlanExpiresAt() : null,
                entitlementService.proAiAvailable(user),
                user.isGuest(),
                user.isGuest() ? user.getGuestExpiresAt() : null
        );
    }

    @Transactional
    public AccountDtos.MeResponse completeOnboarding(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        if (user.getOnboardingDoneAt() == null) {
            user.setOnboardingDoneAt(Instant.now(clock));
            userRepository.saveAndFlush(user);
            log.info("Completed guided onboarding userId={}", userId);
        }
        return getMe(userId);
    }

    @Transactional(readOnly = true)
    public AccountDtos.UserSettingsResponse getSettings(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        UserSettingsEntity settings = settingsRepository.findById(userId)
                .orElseGet(() -> {
                    UserSettingsEntity defaults = new UserSettingsEntity();
                    defaults.setUserId(userId);
                    return defaults;
                });
        return toSettingsResponse(user, settings);
    }

    @Transactional
    public AccountDtos.UserSettingsResponse updateSettings(
            UUID userId,
            AccountDtos.UpdateSettingsRequest request
    ) {
        UserEntity user = requireActiveUser(userId);
        if (user.isGuest() && (request.defaultProvider() != null
                || request.defaultModel() != null
                || request.aiBillingMode() != null
                || request.proDefaultModel() != null
                || Boolean.TRUE.equals(request.reminderEmail())
                || Boolean.TRUE.equals(request.reminderPush()))) {
            throw GuestGuard.guestActionNotAllowed();
        }
        Instant now = Instant.now(clock);

        if (request.locale() != null && !request.locale().isBlank()) {
            user.setLocale(AuthService.normalizeLocale(request.locale()));
            userRepository.save(user);
        }

        UserSettingsEntity settings = settingsRepository.findById(userId).orElseGet(() -> {
            UserSettingsEntity created = new UserSettingsEntity();
            created.setUserId(userId);
            created.setUpdatedAt(now);
            return created;
        });

        if (request.readerPrefs() != null) {
            settings.setReaderPrefs(request.readerPrefs());
        }
        if (request.defaultProvider() != null) {
            settings.setDefaultProvider(request.defaultProvider().isBlank() ? null : request.defaultProvider().trim());
        }
        if (request.defaultModel() != null) {
            settings.setDefaultModel(request.defaultModel().isBlank() ? null : request.defaultModel().trim());
        }
        if (request.desiredRetention() != null) {
            settings.setDesiredRetention(request.desiredRetention());
        }
        if (request.aiResponseLanguage() != null && !request.aiResponseLanguage().isBlank()) {
            settings.setAiResponseLanguage(request.aiResponseLanguage().trim());
        }
        if (request.translateTo() != null && !request.translateTo().isBlank()) {
            settings.setTranslateTo(request.translateTo().trim());
        }
        if (request.timezone() != null && !request.timezone().isBlank()) {
            settings.setTimezone(request.timezone().trim());
        }
        if (request.reminderTime() != null) {
            settings.setReminderTime(request.reminderTime());
        }
        if (request.reminderPush() != null) {
            settings.setReminderPush(request.reminderPush());
        }
        if (request.reminderEmail() != null) {
            settings.setReminderEmail(request.reminderEmail());
        }
        if (request.aiBillingMode() != null && !request.aiBillingMode().isBlank()) {
            String mode = request.aiBillingMode().trim().toLowerCase(java.util.Locale.ROOT);
            if (!BillingPlans.AI_MODES.contains(mode)) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-ai-billing-mode",
                        "Modalità AI non valida",
                        "Scegli auto, pro_included oppure byok."
                );
            }
            settings.setAiBillingMode(mode);
        }
        if (request.proDefaultModel() != null) {
            String model = request.proDefaultModel().trim();
            if (!model.isEmpty() && proAiBudgetService.findProModel(model).isEmpty()) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "pro-model-not-allowed",
                        "Modello non incluso nel Pro",
                        "Scegli uno dei modelli inclusi nel Piano Pro."
                );
            }
            settings.setProDefaultModel(model.isEmpty() ? null : model);
        }
        settings.setUpdatedAt(now);
        settingsRepository.save(settings);

        return toSettingsResponse(user, settings);
    }

    @Transactional(readOnly = true)
    public byte[] exportUserDataZip(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        guestGuard.requireNonGuest(user);
        AccountDtos.UserSettingsResponse settings = getSettings(userId);
        Instant exportedAt = Instant.now(clock);

        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {

            Map<String, Object> metadata = new LinkedHashMap<>();
            metadata.put("userId", user.getId());
            metadata.put("email", user.getEmail());
            metadata.put("displayName", user.getDisplayName());
            metadata.put("locale", user.getLocale());
            metadata.put("plan", entitlementService.effectivePlan(user));
            metadata.put("createdAt", user.getCreatedAt());
            metadata.put("exportedAt", exportedAt);
            metadata.put("settings", settings);
            List<Map<String, Object>> linkedAccounts = oauthRepository.findAllByUserIdOrderByCreatedAtAsc(userId)
                    .stream()
                    .filter(row -> !SocialAccountLinker.isYouTubePlaceholderSubject(row.getSubject()))
                    .map(row -> {
                        Map<String, Object> item = new LinkedHashMap<>();
                        item.put("provider", row.getProvider());
                        item.put("email", row.getEmail());
                        item.put("linkedAt", row.getCreatedAt());
                        return item;
                    })
                    .toList();
            metadata.put("linkedAccounts", linkedAccounts);

            writeZipEntry(zos, "account.json",
                    objectMapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(metadata));

            String notesMarkdown = """
                    # Esportazione note e sottolineature — Ancora

                    Account: %s
                    Data esportazione: %s

                    *(I file Markdown per ciascun libro e video compaiono in questa cartella man mano che aggiungi sottolineature e note.)*
                    """.formatted(user.getEmail(), exportedAt);
            writeZipEntry(zos, "notes/README.md", notesMarkdown.getBytes(StandardCharsets.UTF_8));
            for (Map.Entry<String, String> mdFile : annotationService.exportAllUserMarkdownFiles(userId).entrySet()) {
                writeZipEntry(zos, "notes/" + mdFile.getKey(), mdFile.getValue().getBytes(StandardCharsets.UTF_8));
            }

            String flashcardsCsv = cardService.exportUserCardsCsv(userId);
            writeZipEntry(zos, "flashcards.csv", flashcardsCsv.getBytes(StandardCharsets.UTF_8));

            writeZipEntry(zos, "ai_usage.json",
                    objectMapper.writerWithDefaultPrettyPrinter()
                            .writeValueAsBytes(aiKeyAndUsageService.getUsage(userId)));

            writeZipEntry(zos, "studio_artifacts.json",
                    objectMapper.writerWithDefaultPrettyPrinter()
                            .writeValueAsBytes(studioAiService.exportUserArtifacts(userId)));

            writeZipEntry(zos, "projects.json",
                    objectMapper.writerWithDefaultPrettyPrinter()
                            .writeValueAsBytes(projectService.exportUserProjects(userId)));

            writeZipEntry(zos, "exams.json",
                    objectMapper.writerWithDefaultPrettyPrinter()
                            .writeValueAsBytes(examService.exportUserExams(userId)));

            writeZipEntry(zos, "document_tocs.json",
                    objectMapper.writerWithDefaultPrettyPrinter()
                            .writeValueAsBytes(documentTocService.exportUserDocumentTocs(userId)));

            writeZipEntry(zos, "billing_summary.json",
                    objectMapper.writerWithDefaultPrettyPrinter()
                            .writeValueAsBytes(entitlementService.exportSummary(
                                    userId,
                                    proAiBudgetService.getSnapshot(userId),
                                    trialAiBudgetService.getSnapshot(user))));

            zos.finish();
            return baos.toByteArray();
        } catch (IOException ex) {
            throw new IllegalStateException("Errore durante la generazione dell'archivio di esportazione", ex);
        }
    }

    /**
     * Eliminazione self-service dell'account (F-04): transazione DB breve (zero HTTP dentro i lock)
     * seguita da disdetta Paddle e pulizia storage S3 post-commit.
     */
    public void deleteAccount(UUID userId) {
        List<BillingEntitlementService.SubscriptionRow> cancellableSubs = transactionTemplate.execute(status -> {
            List<BillingEntitlementService.SubscriptionRow> subs = lockDependenciesForDeletion(userId);
            UserEntity user = userRepository.findByIdForUpdate(userId)
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.UNAUTHORIZED,
                            "unauthorized",
                            "Autenticazione richiesta",
                            "Account non trovato."
                    ));
            guestGuard.requireNonGuest(user);
            deleteLockedUserInTx(user);
            return subs;
        });

        boolean s3Cleaned = cleanupDeletedAccountExternals(userId, cancellableSubs);
        log.info("Deleted user account and associated data userId={} s3Cleaned={}", userId, s3Cleaned);
    }

    /**
     * Acquisisce i lock sulle tabelle collegate prima del lock su {@code users} (ordine gerarchico
     * fisso: {@code billing_subscriptions} -> {@code trial_ai_wallets} -> {@code users}) per evitare
     * deadlock AB-BA con webhook Paddle e prenotazioni trial AI.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public List<BillingEntitlementService.SubscriptionRow> lockDependenciesForDeletion(UUID userId) {
        List<BillingEntitlementService.SubscriptionRow> cancellableSubs =
                entitlementService.lockAndFindCancellableSubscriptions(userId);
        trialAiBudgetService.lockWalletForUser(userId);
        return cancellableSubs;
    }

    /**
     * Elimina nel DB un account già bloccato con {@code FOR UPDATE} e validato:
     * imposta la retention anti-abuso sul wallet trial (F-191), revoca tutte le sessioni JDBC
     * ed elimina la riga {@code users} (con cascade immediato su tutti i dati dell'utente).
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteLockedUserInTx(UserEntity user) {
        trialAiBudgetService.markWalletOrphanedOnAccountDeletion(user.getId());
        sessionManager.deleteAllUserSessions(user.getId());
        userRepository.delete(user);
        userRepository.flush();
    }

    /**
     * Esegue le pulizie esterne (Paddle + storage S3) fuori da qualsiasi transazione DB,
     * solo dopo il commit della cancellazione account (F-04).
     */
    public boolean cleanupDeletedAccountExternals(
            UUID userId,
            List<BillingEntitlementService.SubscriptionRow> cancellableSubs
    ) {
        entitlementService.cancelCapturedSubscriptionsForAccountDeletion(cancellableSubs);
        return tryPurgeUserStoragePrefix(userId);
    }

    public void requireVerifiedEmail(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        guestGuard.requireNonGuest(user);
        if (user.getEmailVerifiedAt() == null) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "email-not-verified",
                    "Email non verificata",
                    "Conferma il tuo indirizzo email prima di caricare file nella libreria."
            );
        }
    }

    public void purgeUserStoragePrefix(UUID userId) {
        tryPurgeUserStoragePrefix(userId);
    }

    /**
     * Rimuove tutti gli oggetti S3 sotto {@code users/{userId}/}.
     * Restituisce {@code true} solo se l'elenco e l'eliminazione hanno avuto successo:
     * consente a {@link GuestCleanupService} di non eliminare la riga DB in caso di errore S3.
     */
    public boolean tryPurgeUserStoragePrefix(UUID userId) {
        String prefix = "users/" + userId + "/";
        try {
            String continuationToken = null;
            do {
                ListObjectsV2Response listResponse = s3Client.listObjectsV2(ListObjectsV2Request.builder()
                        .bucket(storageProperties.bucket())
                        .prefix(prefix)
                        .continuationToken(continuationToken)
                        .build());

                if (listResponse.hasContents() && !listResponse.contents().isEmpty()) {
                    List<ObjectIdentifier> identifiers = listResponse.contents().stream()
                            .map(obj -> ObjectIdentifier.builder().key(obj.key()).build())
                            .toList();
                    s3Client.deleteObjects(DeleteObjectsRequest.builder()
                            .bucket(storageProperties.bucket())
                            .delete(Delete.builder().objects(identifiers).quiet(true).build())
                            .build());
                }
                continuationToken = listResponse.isTruncated() ? listResponse.nextContinuationToken() : null;
            } while (continuationToken != null);
            return true;
        } catch (Exception ex) {
            log.warn("S3 prefix cleanup skipped or unreachable for userId={}: {}",
                    userId, ex.getClass().getSimpleName());
            return false;
        }
    }

    private UserEntity requireActiveUser(UUID userId) {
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

    private static AccountDtos.UserSettingsResponse toSettingsResponse(
            UserEntity user,
            UserSettingsEntity s
    ) {
        return new AccountDtos.UserSettingsResponse(
                user.getLocale(),
                s.getReaderPrefs(),
                s.getDefaultProvider(),
                s.getDefaultModel(),
                s.getDesiredRetention(),
                s.getAiResponseLanguage(),
                s.getTranslateTo(),
                s.getTimezone(),
                s.getReminderTime(),
                s.isReminderPush(),
                s.isReminderEmail(),
                BillingPlans.normalizeAiMode(s.getAiBillingMode()),
                s.getProDefaultModel()
        );
    }

    private static void writeZipEntry(ZipOutputStream zos, String name, byte[] content) throws IOException {
        ZipEntry entry = new ZipEntry(name);
        zos.putNextEntry(entry);
        zos.write(content);
        zos.closeEntry();
    }
}
