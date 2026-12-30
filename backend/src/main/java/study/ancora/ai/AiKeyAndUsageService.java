package study.ancora.ai;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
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
import org.springframework.transaction.annotation.Transactional;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.billing.BillingDtos;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.billing.BillingPlans;
import study.ancora.billing.BillingProvider;
import study.ancora.billing.ProAiBudgetService;
import study.ancora.billing.TrialAiBudgetService;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.error.ApiProblemException;

/**
 * Gestione chiavi BYOK cifrate AES-256-GCM (F-40, F-41, NF-04), registro d'uso senza testo (F-47, NF-12)
 * e risoluzione della sorgente di addebito AI in piena coesistenza tra BYOK e crediti inclusi nel Pro
 * (docs/pro.md §4.3.1): gli utenti Free mantengono esattamente il comportamento BYOK precedente.
 */
@Service
public class AiKeyAndUsageService {

    private static final Logger log = LoggerFactory.getLogger(AiKeyAndUsageService.class);
    private static final List<String> FALLBACK_PROVIDER_ORDER = List.of("openrouter", "openai", "anthropic");
    private static final Set<String> FALLBACK_TO_BYOK_CODES = Set.of("pro-ai-budget-exceeded", "pro-ai-concurrency-limit");

    private final JdbcTemplate jdbcTemplate;
    private final UserSettingsRepository settingsRepository;
    private final UserRepository userRepository;
    private final EncryptionService encryptionService;
    private final BillingEntitlementService entitlementService;
    private final ProAiBudgetService proAiBudgetService;
    private final TrialAiBudgetService trialAiBudgetService;
    private final BillingProvider billingProvider;
    private final AiUsageRequestWriter usageRequestWriter;
    private final Clock clock;
    private final Map<String, AiProvider> providersById;

    public AiKeyAndUsageService(
            JdbcTemplate jdbcTemplate,
            UserSettingsRepository settingsRepository,
            UserRepository userRepository,
            EncryptionService encryptionService,
            BillingEntitlementService entitlementService,
            ProAiBudgetService proAiBudgetService,
            TrialAiBudgetService trialAiBudgetService,
            BillingProvider billingProvider,
            AiUsageRequestWriter usageRequestWriter,
            List<AiProvider> providers,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.settingsRepository = settingsRepository;
        this.userRepository = userRepository;
        this.encryptionService = encryptionService;
        this.entitlementService = entitlementService;
        this.proAiBudgetService = proAiBudgetService;
        this.trialAiBudgetService = trialAiBudgetService;
        this.billingProvider = billingProvider;
        this.usageRequestWriter = usageRequestWriter;
        this.clock = clock;

        Map<String, AiProvider> map = new LinkedHashMap<>();
        for (AiProvider p : providers) {
            map.put(p.providerId(), p);
        }
        this.providersById = Map.copyOf(map);
    }

    @Transactional(readOnly = true)
    public AiDtos.AiKeysListResponse listKeys(UUID userId) {
        List<AiDtos.ApiKeyResponse> keys = jdbcTemplate.query(
                "SELECT provider, last4, verified_at, updated_at FROM api_keys WHERE user_id = ? ORDER BY provider ASC",
                (rs, rowNum) -> new AiDtos.ApiKeyResponse(
                        rs.getString("provider"),
                        rs.getString("last4"),
                        rs.getTimestamp("verified_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId
        );
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        UserEntity user = userRepository.findById(userId).orElse(null);
        boolean proText = user != null && entitlementService.proAiAvailable(user);
        boolean proTranscription = user != null && entitlementService.proTranscriptionAvailable(user);
        String proDefault = proText
                ? proAiBudgetService.resolveProModel(null, settings != null ? settings.getProDefaultModel() : null)
                : (settings != null ? settings.getProDefaultModel() : null);
        BillingDtos.TrialAiBudgetDto trialBudget = trialAiBudgetService.getSnapshot(user);
        boolean hasByokKeys = !keys.isEmpty();
        boolean trialAvailable = !proText
                && !hasByokKeys
                && TrialAiBudgetService.STATUS_AVAILABLE.equals(trialBudget.status());
        String trialDefault = trialAiBudgetService.isEnabled() && !proText
                ? trialAiBudgetService.resolveTrialModel(null)
                : null;
        return new AiDtos.AiKeysListResponse(
                keys,
                settings != null ? settings.getDefaultProvider() : null,
                settings != null ? settings.getDefaultModel() : null,
                proText,
                proTranscription,
                BillingPlans.normalizeAiMode(settings != null ? settings.getAiBillingMode() : null),
                proDefault,
                proText ? proModelOptions() : List.of(),
                proAiBudgetService.getSnapshot(userId),
                trialAvailable,
                trialDefault,
                trialAvailable ? trialModelOptions() : List.of(),
                trialBudget,
                billingProvider.checkoutEnabled()
        );
    }

    @Transactional
    public AiDtos.ApiKeyResponse saveAndVerifyKey(UUID userId, String rawProvider, String rawApiKey) {
        AiProvider provider = requireProvider(rawProvider);
        String cleanKey = rawApiKey == null ? "" : rawApiKey.trim();
        if (cleanKey.length() < 8) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-ai-key",
                    "Chiave API non valida",
                    "Inserisci una chiave API completa per " + provider.displayName() + "."
            );
        }

        provider.verifyKey(cleanKey);

        String last4 = cleanKey.substring(cleanKey.length() - 4);
        EncryptionService.EncryptedPayload enc = encryptionService.encrypt(cleanKey);
        Instant now = Instant.now(clock);
        Timestamp ts = Timestamp.from(now);

        jdbcTemplate.update(
                """
                INSERT INTO api_keys (id, user_id, provider, key_ciphertext, key_nonce, last4, verified_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, provider) DO UPDATE
                    SET key_ciphertext = EXCLUDED.key_ciphertext,
                        key_nonce = EXCLUDED.key_nonce,
                        last4 = EXCLUDED.last4,
                        verified_at = EXCLUDED.verified_at,
                        updated_at = EXCLUDED.updated_at
                """,
                UUID.randomUUID(),
                userId,
                provider.providerId(),
                enc.ciphertext(),
                enc.nonce(),
                last4,
                ts,
                ts,
                ts
        );

        UserSettingsEntity settings = settingsRepository.findById(userId).orElseGet(() -> {
            UserSettingsEntity s = new UserSettingsEntity();
            s.setUserId(userId);
            return s;
        });
        if (settings.getDefaultProvider() == null || settings.getDefaultProvider().isBlank()) {
            settings.setDefaultProvider(provider.providerId());
            settings.setDefaultModel(provider.defaultModel());
            settings.setUpdatedAt(now);
            settingsRepository.save(settings);
        }

        log.info("Stored encrypted BYOK key userId={} provider={}", userId, provider.providerId());
        return new AiDtos.ApiKeyResponse(provider.providerId(), last4, now, now);
    }

    @Transactional
    public void deleteKey(UUID userId, String rawProvider) {
        AiProvider provider = requireProvider(rawProvider);
        int affected = jdbcTemplate.update(
                "DELETE FROM api_keys WHERE user_id = ? AND provider = ?",
                userId,
                provider.providerId()
        );
        if (affected == 0) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "ai-key-not-found",
                    "Chiave non trovata",
                    "Nessuna chiave registrata per " + provider.displayName() + "."
            );
        }

        settingsRepository.findById(userId).ifPresent(settings -> {
            if (provider.providerId().equals(settings.getDefaultProvider())) {
                List<String> others = jdbcTemplate.queryForList(
                        "SELECT provider FROM api_keys WHERE user_id = ? ORDER BY created_at ASC",
                        String.class,
                        userId
                );
                if (others.isEmpty()) {
                    settings.setDefaultProvider(null);
                    settings.setDefaultModel(null);
                } else {
                    AiProvider next = providersById.get(others.getFirst());
                    settings.setDefaultProvider(next.providerId());
                    settings.setDefaultModel(next.defaultModel());
                }
                settings.setUpdatedAt(Instant.now(clock));
                settingsRepository.save(settings);
            }
        });
        log.info("Removed BYOK key userId={} provider={}", userId, provider.providerId());
    }

    @Transactional(readOnly = true)
    public AiDtos.AiModelsResponse listModels(UUID userId, String requestedProvider) {
        ResolvedKey resolved = resolveForEstimate(userId, requestedProvider, null);
        if (resolved.proIncluded()) {
            return new AiDtos.AiModelsResponse(BillingPlans.PRO_PROVIDER_ID, proModelOptions());
        }
        if (resolved.freeTrial()) {
            return new AiDtos.AiModelsResponse(BillingPlans.TRIAL_PROVIDER_ID, trialModelOptions());
        }
        return new AiDtos.AiModelsResponse(
                resolved.provider().providerId(),
                resolved.provider().listModels(resolved.decryptedKey())
        );
    }

    // =========================================================================
    // Risoluzione della sorgente di addebito (BYOK | crediti Pro inclusi)
    // =========================================================================

    /**
     * Risolve la chiave per un'azione AI e, se si usano i crediti Pro, prenota atomicamente il costo stimato.
     * Ogni ResolvedKey restituito con reservationId deve essere chiuso con
     * {@link #recordRequest(UUID, UUID, UUID, String, ResolvedKey, int, int, Integer, String)}
     * oppure {@link #releaseReservation(ResolvedKey)}.
     */
    public ResolvedKey resolveAndReserveForAction(
            UUID userId,
            String requestedProvider,
            String requestedModel,
            String action,
            int estimatedInputTokens,
            int estimatedOutputTokens
    ) {
        return resolveAndReserveForAction(
                userId, requestedProvider, requestedModel, action, estimatedInputTokens, estimatedOutputTokens, false);
    }

    public ResolvedKey resolveAndReserveForAction(
            UUID userId,
            String requestedProvider,
            String requestedModel,
            String action,
            int estimatedInputTokens,
            int estimatedOutputTokens,
            boolean hasImage
    ) {
        return resolve(
                userId, requestedProvider, requestedModel, true, true, action,
                estimatedInputTokens, estimatedOutputTokens, hasImage);
    }

    /** Come la risoluzione per azione ma senza prenotazione (stime di costo, elenco modelli). */
    public ResolvedKey resolveForEstimate(UUID userId, String requestedProvider, String requestedModel) {
        return resolve(userId, requestedProvider, requestedModel, false, true, "estimate", 0, 0, false);
    }

    /**
     * Risoluzione silenziosa per la traduzione rapida: crediti Pro se disponibili, altrimenti BYOK,
     * altrimenti null (il chiamante ripiega su LibreTranslate). Non consuma mai crediti di prova (F-190).
     */
    public ResolvedKey resolveForTranslationOrNull(UUID userId, int estimatedInputTokens) {
        try {
            return resolve(userId, null, null, true, false, "translate", estimatedInputTokens, 260, false);
        } catch (ApiProblemException ex) {
            // Nessuna chiave BYOK, crediti Pro esauriti o non disponibili: ripiego su LibreTranslate
            return null;
        }
    }

    public int trialMaxOutputTokens() {
        return trialAiBudgetService.maxOutputTokens();
    }

    public void releaseReservation(ResolvedKey resolved) {
        if (resolved == null || resolved.reservationId() == null) {
            return;
        }
        if (resolved.proIncluded()) {
            try {
                proAiBudgetService.settleText(resolved.reservationId(), resolved.model(), 0, 0, false);
            } catch (RuntimeException ex) {
                log.warn("Unable to release Pro AI reservation reason={}", ex.getClass().getSimpleName());
            }
        } else if (resolved.freeTrial()) {
            try {
                trialAiBudgetService.settleText(resolved.reservationId(), resolved.model(), 0, 0, false);
            } catch (RuntimeException ex) {
                log.warn("Unable to release Trial AI reservation reason={}", ex.getClass().getSimpleName());
            }
        }
    }

    private ResolvedKey resolve(
            UUID userId,
            String requestedProvider,
            String requestedModel,
            boolean reserve,
            boolean allowTrial,
            String action,
            int estIn,
            int estOut,
            boolean hasImage
    ) {
        String provider = requestedProvider == null || requestedProvider.isBlank()
                ? null
                : requestedProvider.trim().toLowerCase(Locale.ROOT);
        boolean wantsPro = BillingPlans.PRO_PROVIDER_ID.equals(provider);
        boolean wantsTrial = BillingPlans.TRIAL_PROVIDER_ID.equals(provider);
        if (provider != null && !wantsPro && !wantsTrial) {
            // Scelta esplicita di un provider BYOK: comportamento identico a prima
            return requireResolvedKey(userId, provider, requestedModel);
        }

        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        UserEntity user = userRepository.findById(userId).orElse(null);
        boolean isEffectivePro = user != null && entitlementService.isEffectivePro(user);

        if (wantsTrial) {
            return resolveExplicitTrial(
                    userId, user, isEffectivePro, settings, requestedModel, reserve, action, estIn, estOut, hasImage);
        }

        boolean proAvailable = user != null && entitlementService.proAiAvailable(user);
        String mode = proAvailable
                ? BillingPlans.normalizeAiMode(settings != null ? settings.getAiBillingMode() : null)
                : BillingPlans.AI_MODE_BYOK;

        if (!proAvailable || BillingPlans.AI_MODE_BYOK.equals(mode)) {
            ResolvedKey byok = findPreferredKeyOrNull(userId, wantsPro ? null : requestedModel, settings);
            if (byok != null) {
                return byok;
            }
            if (!wantsPro
                    && allowTrial
                    && !isEffectivePro
                    && user != null
                    && !user.isGuest()
                    && user.getEmailVerifiedAt() != null
                    && trialAiBudgetService.isEnabled()) {
                return resolveTrialInternal(userId, requestedModel, reserve, action, estIn, estOut, hasImage);
            }
            throw missingKeyException();
        }

        boolean allowByokFallback = BillingPlans.AI_MODE_AUTO.equals(mode);
        String proModel;
        try {
            proModel = proAiBudgetService.resolveProModel(
                    requestedModel, settings != null ? settings.getProDefaultModel() : null);
        } catch (ApiProblemException modelEx) {
            if (allowByokFallback && !wantsPro) {
                ResolvedKey byok = findPreferredKeyOrNull(userId, requestedModel, settings);
                if (byok != null) {
                    return byok;
                }
            }
            throw modelEx;
        }

        if (hasImage) {
            boolean supportsVision = proAiBudgetService.findProModel(proModel)
                    .map(study.ancora.billing.BillingProperties.ProModel::vision)
                    .orElse(true);
            if (!supportsVision) {
                throw OpenAiCompatibleSupport.visionUnsupportedProblem("AI Pro");
            }
        }

        AiProvider openRouter = providersById.get("openrouter");
        if (!reserve) {
            return new ResolvedKey(openRouter, proModel, proAiBudgetService.masterOpenRouterKey(),
                    BillingPlans.BILLING_SOURCE_PRO, null);
        }
        int totalEstIn = estIn + (hasImage ? AiActionStreamService.estimateImageTokensForModel(proModel) : 0);
        try {
            BillingDtos.ReservationHandle handle =
                    proAiBudgetService.reserveForText(userId, action, proModel, totalEstIn, estOut);
            return new ResolvedKey(openRouter, proModel, proAiBudgetService.masterOpenRouterKey(),
                    BillingPlans.BILLING_SOURCE_PRO, handle.reservationId());
        } catch (ApiProblemException budgetEx) {
            if (allowByokFallback && FALLBACK_TO_BYOK_CODES.contains(budgetEx.getCode())) {
                ResolvedKey byok = findPreferredKeyOrNull(userId, null, settings);
                if (byok != null) {
                    return byok;
                }
            }
            throw budgetEx;
        }
    }

    private ResolvedKey resolveExplicitTrial(
            UUID userId,
            UserEntity user,
            boolean isEffectivePro,
            UserSettingsEntity settings,
            String requestedModel,
            boolean reserve,
            String action,
            int estIn,
            int estOut,
            boolean hasImage
    ) {
        if (!trialAiBudgetService.isEnabled()) {
            throw missingKeyException();
        }
        if (user == null || user.isGuest() || isEffectivePro || findPreferredKeyOrNull(userId, null, settings) != null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "trial-not-applicable",
                    "Prova AI non applicabile",
                    "I crediti di prova gratuiti sono riservati agli account Free senza chiave API personale."
            );
        }
        if (user.getEmailVerifiedAt() == null) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN,
                    "email-not-verified",
                    "Email non verificata",
                    "Conferma il tuo indirizzo email per attivare i crediti AI di prova gratuiti."
            );
        }
        return resolveTrialInternal(userId, requestedModel, reserve, action, estIn, estOut, hasImage);
    }

    private ResolvedKey resolveTrialInternal(
            UUID userId,
            String requestedModel,
            boolean reserve,
            String action,
            int estIn,
            int estOut,
            boolean hasImage
    ) {
        String trialModel = trialAiBudgetService.resolveTrialModel(requestedModel);
        if (hasImage) {
            boolean supportsVision = trialAiBudgetService.findTrialModel(trialModel)
                    .map(study.ancora.billing.BillingProperties.ProModel::vision)
                    .orElse(true);
            if (!supportsVision) {
                throw OpenAiCompatibleSupport.visionUnsupportedProblem("AI Prova");
            }
        }
        AiProvider openRouter = providersById.get("openrouter");
        if (!reserve) {
            return new ResolvedKey(openRouter, trialModel, trialAiBudgetService.effectiveOpenRouterKey(),
                    BillingPlans.BILLING_SOURCE_TRIAL, null);
        }
        int totalEstIn = estIn + (hasImage ? AiActionStreamService.estimateImageTokensForModel(trialModel) : 0);
        BillingDtos.ReservationHandle handle =
                trialAiBudgetService.reserveForTrial(userId, action, trialModel, totalEstIn, estOut);
        return new ResolvedKey(openRouter, trialModel, trialAiBudgetService.effectiveOpenRouterKey(),
                BillingPlans.BILLING_SOURCE_TRIAL, handle.reservationId());
    }

    public ResolvedKey requireResolvedKey(UUID userId, String requestedProvider, String requestedModel) {
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);

        if (requestedProvider != null && !requestedProvider.isBlank()) {
            AiProvider p = requireProvider(requestedProvider);
            String secret = decryptKeyOrNull(userId, p.providerId());
            if (secret == null) {
                throw missingKeyException();
            }
            return new ResolvedKey(p, chooseModel(p, requestedModel, settings), secret);
        }

        ResolvedKey optional = findPreferredKeyOrNull(userId, requestedModel, settings);
        if (optional == null) {
            throw missingKeyException();
        }
        return optional;
    }

    public ResolvedKey findPreferredKeyOrNull(UUID userId, String requestedModel, UserSettingsEntity settings) {
        if (settings != null && settings.getDefaultProvider() != null && !settings.getDefaultProvider().isBlank()) {
            AiProvider pref = providersById.get(settings.getDefaultProvider().trim().toLowerCase(Locale.ROOT));
            if (pref != null) {
                String secret = decryptKeyOrNull(userId, pref.providerId());
                if (secret != null) {
                    return new ResolvedKey(pref, chooseModel(pref, requestedModel, settings), secret);
                }
            }
        }
        for (String id : FALLBACK_PROVIDER_ORDER) {
            String secret = decryptKeyOrNull(userId, id);
            if (secret != null) {
                AiProvider p = providersById.get(id);
                return new ResolvedKey(p, chooseModel(p, requestedModel, settings), secret);
            }
        }
        return null;
    }

    // =========================================================================
    // Registro d'uso senza testo (F-47, NF-12)
    // =========================================================================

    /**
     * Registra una richiesta AI e, per i crediti Pro, chiude la prenotazione addebitando il costo reale.
     */
    public void recordRequest(
            UUID id,
            UUID userId,
            UUID documentId,
            String action,
            ResolvedKey resolved,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status
    ) {
        long costMicros = 0L;
        String billingSource = BillingPlans.BILLING_SOURCE_BYOK;
        if (resolved.proIncluded()) {
            billingSource = BillingPlans.BILLING_SOURCE_PRO;
            costMicros = resolved.reservationId() != null
                    ? proAiBudgetService.settleText(resolved.reservationId(), resolved.model(),
                            inputTokens, outputTokens, "succeeded".equals(status))
                    : proAiBudgetService.computeTextCostMicros(resolved.model(), inputTokens, outputTokens);
        } else if (resolved.freeTrial()) {
            billingSource = BillingPlans.BILLING_SOURCE_TRIAL;
            costMicros = resolved.reservationId() != null
                    ? trialAiBudgetService.settleText(resolved.reservationId(), resolved.model(),
                            inputTokens, outputTokens, "succeeded".equals(status))
                    : trialAiBudgetService.computeTextCostMicros(resolved.model(), inputTokens, outputTokens);
        }
        insertRequest(id, userId, documentId, action, resolved.provider().providerId(), resolved.model(),
                inputTokens, outputTokens, audioSeconds, status, billingSource, costMicros);
    }

    public void recordRequest(
            UUID id,
            UUID userId,
            UUID documentId,
            String action,
            String provider,
            String model,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status
    ) {
        insertRequest(id, userId, documentId, action, provider, model, inputTokens, outputTokens, audioSeconds,
                status, BillingPlans.BILLING_SOURCE_BYOK, 0L);
    }

    public void recordTranscriptionRequest(
            UUID id,
            UUID userId,
            UUID documentId,
            String model,
            int audioSeconds,
            String status,
            String billingSource,
            long costMicros
    ) {
        insertRequest(id, userId, documentId, "transcribe", "openai", model, 0, 0, audioSeconds, status,
                billingSource, costMicros);
    }

    private void insertRequest(
            UUID id,
            UUID userId,
            UUID documentId,
            String action,
            String provider,
            String model,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status,
            String billingSource,
            long costMicros
    ) {
        usageRequestWriter.insertQuietly(
                id,
                userId,
                documentId,
                action,
                provider,
                model,
                inputTokens,
                outputTokens,
                audioSeconds,
                status,
                billingSource,
                costMicros
        );
    }

    @Transactional(readOnly = true)
    public AiDtos.AiUsageSummaryResponse getUsage(UUID userId) {
        List<AiDtos.AiModelUsageBreakdown> byModel = jdbcTemplate.query(
                """
                SELECT provider, model,
                       COUNT(*) AS req_count,
                       COALESCE(SUM(input_tokens), 0) AS in_tok,
                       COALESCE(SUM(output_tokens), 0) AS out_tok
                FROM ai_requests
                WHERE user_id = ?
                GROUP BY provider, model
                ORDER BY req_count DESC, provider ASC
                """,
                (rs, rowNum) -> new AiDtos.AiModelUsageBreakdown(
                        rs.getString("provider"),
                        rs.getString("model"),
                        rs.getLong("req_count"),
                        rs.getLong("in_tok"),
                        rs.getLong("out_tok")
                ),
                userId
        );

        long totalReqs = byModel.stream().mapToLong(AiDtos.AiModelUsageBreakdown::requestCount).sum();
        long totalIn = byModel.stream().mapToLong(AiDtos.AiModelUsageBreakdown::inputTokens).sum();
        long totalOut = byModel.stream().mapToLong(AiDtos.AiModelUsageBreakdown::outputTokens).sum();

        List<AiDtos.AiBillingSourceBreakdown> byBillingSource = jdbcTemplate.query(
                """
                SELECT billing_source,
                       COUNT(*) AS req_count,
                       COALESCE(SUM(estimated_cost_micros), 0) AS cost_micros
                FROM ai_requests
                WHERE user_id = ?
                GROUP BY billing_source
                ORDER BY billing_source ASC
                """,
                (rs, rowNum) -> new AiDtos.AiBillingSourceBreakdown(
                        rs.getString("billing_source"),
                        rs.getLong("req_count"),
                        rs.getLong("cost_micros")
                ),
                userId
        );

        List<AiDtos.AiUsageEntryDto> recent = jdbcTemplate.query(
                """
                SELECT id, document_id, action, provider, model, input_tokens, output_tokens, audio_seconds,
                       status, billing_source, estimated_cost_micros, created_at
                FROM ai_requests
                WHERE user_id = ?
                ORDER BY created_at DESC
                LIMIT 50
                """,
                AiKeyAndUsageService::mapUsageRow,
                userId
        );
        BillingDtos.ProAiBudgetDto budget = proAiBudgetService.getSnapshot(userId);
        return new AiDtos.AiUsageSummaryResponse(
                totalReqs, totalIn, totalOut, byModel, recent, byBillingSource,
                budget.active() ? budget.spentMicros() : 0L
        );
    }

    @Transactional
    public int purgeOlderThan(Instant cutoff) {
        return jdbcTemplate.update("DELETE FROM ai_requests WHERE created_at < ?", Timestamp.from(cutoff));
    }

    public AiProvider requireProvider(String rawProvider) {
        if (rawProvider != null) {
            AiProvider found = providersById.get(rawProvider.trim().toLowerCase(Locale.ROOT));
            if (found != null) {
                return found;
            }
        }
        throw new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "unsupported-ai-provider",
                "Provider AI non supportato",
                "Scegli tra OpenRouter, OpenAI e Anthropic."
        );
    }

    public String findDecryptedKeyForProvider(UUID userId, String providerId) {
        return decryptKeyOrNull(userId, providerId.trim().toLowerCase(Locale.ROOT));
    }

    private List<AiDtos.AiModelOption> proModelOptions() {
        return proAiBudgetService.proModels().stream()
                .map(m -> new AiDtos.AiModelOption(
                        m.id(), m.name(), BillingPlans.PRO_PROVIDER_ID,
                        m.inputPerMillionUsd(), m.outputPerMillionUsd(), m.vision()))
                .toList();
    }

    private List<AiDtos.AiModelOption> trialModelOptions() {
        return trialAiBudgetService.trialModels().stream()
                .map(m -> new AiDtos.AiModelOption(
                        m.id(), m.name(), BillingPlans.TRIAL_PROVIDER_ID,
                        m.inputPerMillionUsd(), m.outputPerMillionUsd(), m.vision()))
                .toList();
    }

    private String decryptKeyOrNull(UUID userId, String providerId) {
        List<EncryptionService.EncryptedPayload> rows = jdbcTemplate.query(
                "SELECT key_ciphertext, key_nonce FROM api_keys WHERE user_id = ? AND provider = ? LIMIT 1",
                (rs, rowNum) -> new EncryptionService.EncryptedPayload(
                        rs.getBytes("key_ciphertext"),
                        rs.getBytes("key_nonce")
                ),
                userId,
                providerId
        );
        if (rows.isEmpty()) {
            return null;
        }
        EncryptionService.EncryptedPayload row = rows.getFirst();
        return encryptionService.decrypt(row.ciphertext(), row.nonce());
    }

    private static String chooseModel(AiProvider provider, String requestedModel, UserSettingsEntity settings) {
        if (requestedModel != null && !requestedModel.isBlank()) {
            return requestedModel.trim();
        }
        if (settings != null
                && provider.providerId().equals(settings.getDefaultProvider())
                && settings.getDefaultModel() != null
                && !settings.getDefaultModel().isBlank()) {
            return settings.getDefaultModel().trim();
        }
        return provider.defaultModel();
    }

    private static ApiProblemException missingKeyException() {
        return new ApiProblemException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "ai-key-missing",
                "Chiave AI non configurata",
                "Aggiungi una chiave API (OpenRouter, OpenAI o Anthropic) in Profilo → AI e collegamenti."
        );
    }

    private static AiDtos.AiUsageEntryDto mapUsageRow(ResultSet rs, int rowNum) throws SQLException {
        String docStr = rs.getString("document_id");
        int audioVal = rs.getInt("audio_seconds");
        Integer audioSeconds = rs.wasNull() ? null : audioVal;
        return new AiDtos.AiUsageEntryDto(
                UUID.fromString(rs.getString("id")),
                docStr != null ? UUID.fromString(docStr) : null,
                rs.getString("action"),
                rs.getString("provider"),
                rs.getString("model"),
                rs.getInt("input_tokens"),
                rs.getInt("output_tokens"),
                audioSeconds,
                rs.getString("status"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getString("billing_source"),
                rs.getLong("estimated_cost_micros")
        );
    }

    /**
     * Chiave risolta per una singola chiamata. billingSource: byok | pro_included.
     * reservationId è valorizzato solo per i crediti Pro prenotati. La chiave non compare mai in toString (NF-04).
     */
    public record ResolvedKey(
            AiProvider provider,
            String model,
            String decryptedKey,
            String billingSource,
            UUID reservationId
    ) {
        public ResolvedKey(AiProvider provider, String model, String decryptedKey) {
            this(provider, model, decryptedKey, BillingPlans.BILLING_SOURCE_BYOK, null);
        }

        public boolean proIncluded() {
            return BillingPlans.BILLING_SOURCE_PRO.equals(billingSource);
        }

        public boolean freeTrial() {
            return BillingPlans.BILLING_SOURCE_TRIAL.equals(billingSource);
        }

        public boolean platformFunded() {
            return proIncluded() || freeTrial();
        }

        /** Provider mostrato al client: "pro" / "trial" per crediti piattaforma, altrimenti l'id BYOK. */
        public String publicProviderId() {
            if (proIncluded()) {
                return BillingPlans.PRO_PROVIDER_ID;
            }
            if (freeTrial()) {
                return BillingPlans.TRIAL_PROVIDER_ID;
            }
            return provider.providerId();
        }

        public String publicProviderLabel() {
            if (proIncluded()) {
                return "AI Pro";
            }
            if (freeTrial()) {
                return "AI Prova";
            }
            return provider.displayName();
        }

        @Override
        public String toString() {
            return "ResolvedKey[provider=" + provider.providerId() + ", model=" + model
                    + ", billingSource=" + billingSource + ", decryptedKey=[REDACTED]]";
        }
    }
}
