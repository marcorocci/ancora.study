package study.ancora.billing;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.account.AuthService;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.error.ApiProblemException;

/**
 * Portafoglio AI di prova una tantum per account Free verificati (Fase 19 — F-190..F-193, ADR 0010).
 * <p>
 * Ledger completamente isolato dal Piano Pro: i tetti globali, i lock e gli errori del trial non
 * impattano mai utenti Pro paganti o BYOK. Ordine deterministico di lock in tutte le transazioni:
 * {@code trial_ai_reservations -> trial_ai_wallets -> trial_ai_global_buckets (day) -> (month)}.
 */
@Service
public class TrialAiBudgetService {

    private static final Logger log = LoggerFactory.getLogger(TrialAiBudgetService.class);
    private static final String EMAIL_HMAC_DOMAIN = "ancora-trial-email-v1";

    public static final String STATUS_AVAILABLE = "available";
    public static final String STATUS_EMAIL_UNVERIFIED = "email_unverified";
    public static final String STATUS_EXHAUSTED = "exhausted";
    public static final String STATUS_DAILY_LIMIT_REACHED = "daily_limit_reached";
    public static final String STATUS_GLOBAL_CAP_REACHED = "global_cap_reached";
    public static final String STATUS_ALREADY_CLAIMED = "already_claimed";
    public static final String STATUS_DISABLED = "disabled";
    public static final String STATUS_NOT_APPLICABLE = "not_applicable";

    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final BillingEntitlementService entitlementService;
    private final BillingProperties properties;
    private final EncryptionService encryptionService;
    private final Clock clock;

    public TrialAiBudgetService(
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            BillingEntitlementService entitlementService,
            BillingProperties properties,
            EncryptionService encryptionService,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.entitlementService = entitlementService;
        this.properties = properties;
        this.encryptionService = encryptionService;
        this.clock = clock;
    }

    // =========================================================================
    // Configurazione e calcolo costo
    // =========================================================================

    public boolean isEnabled() {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        return cfg != null
                && cfg.enabled()
                && cfg.budgetMicros() > 0L
                && !effectiveOpenRouterKey().isBlank();
    }

    public String effectiveOpenRouterKey() {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        if (cfg != null && cfg.openrouterApiKey() != null && !cfg.openrouterApiKey().isBlank()) {
            return cfg.openrouterApiKey().trim();
        }
        String proKey = properties.proAi() != null ? properties.proAi().openrouterApiKey() : null;
        return proKey != null ? proKey.trim() : "";
    }

    public List<BillingProperties.ProModel> trialModels() {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        return cfg != null ? cfg.effectiveModels() : BillingProperties.ProModel.TRIAL_DEFAULTS;
    }

    public Optional<BillingProperties.ProModel> findTrialModel(String modelId) {
        if (modelId == null || modelId.isBlank()) {
            return Optional.empty();
        }
        String norm = modelId.trim().toLowerCase(Locale.ROOT);
        return trialModels().stream()
                .filter(m -> m.id().toLowerCase(Locale.ROOT).equals(norm))
                .findFirst();
    }

    public String resolveTrialModel(String requestedModel) {
        if (requestedModel != null && !requestedModel.isBlank()) {
            return findTrialModel(requestedModel)
                    .map(BillingProperties.ProModel::id)
                    .orElseThrow(TrialAiBudgetService::modelNotAllowed);
        }
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        String defaultId = cfg != null ? cfg.defaultModel() : null;
        return findTrialModel(defaultId)
                .map(BillingProperties.ProModel::id)
                .orElse(trialModels().getFirst().id());
    }

    public int maxOutputTokens() {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        return cfg != null && cfg.maxOutputTokens() > 0 ? cfg.maxOutputTokens() : 2_000;
    }

    public long computeTextCostMicros(String modelId, int inputTokens, int outputTokens) {
        BillingProperties.ProModel model = findTrialModel(modelId)
                .orElseGet(() -> trialModels().stream()
                        .max((a, b) -> a.outputPerMillionUsd().compareTo(b.outputPerMillionUsd()))
                        .orElseThrow());
        BigDecimal cost = model.inputPerMillionUsd().multiply(BigDecimal.valueOf(Math.max(0, inputTokens)))
                .add(model.outputPerMillionUsd().multiply(BigDecimal.valueOf(Math.max(0, outputTokens))));
        return cost.setScale(0, RoundingMode.CEILING).longValueExact();
    }

    public String emailHmac(String rawEmail) {
        String canonical = AuthService.canonicalizeEmailForTrial(rawEmail);
        return encryptionService.hmacSha256Hex(EMAIL_HMAC_DOMAIN, canonical);
    }

    // =========================================================================
    // Snapshot solo lettura (sicuro dentro transazioni readOnly)
    // =========================================================================

    @Transactional(readOnly = true)
    public BillingDtos.TrialAiBudgetDto getSnapshot(UserEntity user) {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        int dailyLimit = cfg != null ? Math.max(1, cfg.userDailyMaxActions()) : 20;
        boolean enabled = isEnabled();
        if (!enabled) {
            return BillingDtos.TrialAiBudgetDto.ofStatus(false, STATUS_DISABLED, dailyLimit, false);
        }
        if (user == null || user.isGuest() || entitlementService.isEffectivePro(user)) {
            return BillingDtos.TrialAiBudgetDto.ofStatus(true, STATUS_NOT_APPLICABLE, dailyLimit, false);
        }
        if (user.getEmailVerifiedAt() == null) {
            return BillingDtos.TrialAiBudgetDto.ofStatus(true, STATUS_EMAIL_UNVERIFIED, dailyLimit, false);
        }

        Instant now = Instant.now(clock);
        LocalDate utcDay = LocalDate.ofInstant(now, ZoneOffset.UTC);
        String hmac = emailHmac(user.getEmail());
        WalletRow wallet = findWalletByHmac(hmac).orElse(null);

        if (wallet != null && wallet.userId() != null && !wallet.userId().equals(user.getId())) {
            // Altro account attivo con stessa email canonica (es. alias Gmail): zero leak cross-account
            return BillingDtos.TrialAiBudgetDto.ofStatus(true, STATUS_ALREADY_CLAIMED, dailyLimit, true);
        }

        long budget = wallet != null ? wallet.budgetMicros() : cfg.budgetMicros();
        long spent = wallet != null ? wallet.spentMicros() : 0L;
        long reserved = wallet != null ? wallet.reservedMicros() : 0L;
        long remaining = Math.max(0L, budget - spent - reserved);
        int usedPercent = budget <= 0L ? 100 : (int) Math.min(100L, Math.round(((spent + reserved) * 100.0) / budget));
        int actionsUsed = wallet != null ? wallet.actionsCount() : 0;
        int dailyUsed = (wallet != null && utcDay.equals(wallet.dailyWindowDay())) ? wallet.dailyActionsUsed() : 0;

        String status;
        boolean exhausted = false;
        if (remaining <= 0L) {
            status = STATUS_EXHAUSTED;
            exhausted = true;
        } else if (dailyUsed >= dailyLimit) {
            status = STATUS_DAILY_LIMIT_REACHED;
        } else if (isGlobalCapReached(utcDay, 1L)) {
            status = STATUS_GLOBAL_CAP_REACHED;
        } else {
            status = STATUS_AVAILABLE;
        }

        return new BillingDtos.TrialAiBudgetDto(
                true,
                status,
                budget,
                spent,
                reserved,
                remaining,
                usedPercent,
                actionsUsed,
                dailyLimit,
                dailyUsed,
                exhausted
        );
    }

    @Transactional(readOnly = true)
    public BillingDtos.TrialAiBudgetDto getSnapshot(UUID userId) {
        UserEntity user = userRepository.findById(userId).orElse(null);
        return getSnapshot(user);
    }

    // =========================================================================
    // Prenotazione atomica e chiusura (transazioni REQUIRES_NEW)
    // =========================================================================

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public BillingDtos.ReservationHandle reserveForTrial(
            UUID userId,
            String action,
            String modelId,
            int estimatedInputTokens,
            int estimatedOutputTokens
    ) {
        if (!isEnabled()) {
            throw trialPaused();
        }
        UserEntity user = userRepository.findById(userId).orElse(null);
        if (user == null || user.isGuest() || entitlementService.isEffectivePro(user)) {
            throw trialNotApplicable();
        }
        if (user.getEmailVerifiedAt() == null) {
            throw emailNotVerifiedForTrial();
        }

        BillingProperties.ProModel model = findTrialModel(modelId)
                .orElseThrow(TrialAiBudgetService::modelNotAllowed);
        int boundedOut = Math.min(Math.max(0, estimatedOutputTokens), maxOutputTokens());
        long estimate = computeTextCostMicros(model.id(), estimatedInputTokens, boundedOut);

        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        Instant now = Instant.now(clock);
        LocalDate utcDay = LocalDate.ofInstant(now, ZoneOffset.UTC);
        String dayKey = dayBucketKey(utcDay);
        String monthKey = monthBucketKey(utcDay);
        String hmac = emailHmac(user.getEmail());

        // Lock 1: wallet per email_hmac
        WalletRow wallet = lockOrCreateWallet(userId, hmac, cfg.budgetMicros());

        if (wallet.userId() != null && !wallet.userId().equals(userId)) {
            throw trialBudgetExceeded();
        }
        if (wallet.userId() == null) {
            jdbcTemplate.update(
                    "UPDATE trial_ai_wallets SET user_id = ?, retention_until = NULL WHERE id = ?",
                    userId,
                    wallet.id()
            );
        }

        // Concorrenza massima per utente trial (default 1)
        Integer openCount = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*) FROM trial_ai_reservations
                WHERE wallet_id = ? AND status = 'open' AND expires_at > ?
                """,
                Integer.class,
                wallet.id(),
                Timestamp.from(now)
        );
        if (openCount != null && openCount >= Math.max(1, cfg.maxConcurrentRequestsPerUser())) {
            throw new ApiProblemException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "trial-ai-concurrency-limit",
                    "Richiesta AI già in corso",
                    "Attendi che termini l'azione AI in corso prima di avviarne un'altra."
            );
        }

        // Tetto giornaliero per utente (giorno UTC)
        int dailyLimit = Math.max(1, cfg.userDailyMaxActions());
        int dailyUsed = utcDay.equals(wallet.dailyWindowDay()) ? wallet.dailyActionsUsed() : 0;
        if (dailyUsed >= dailyLimit) {
            throw new ApiProblemException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "trial-ai-daily-limit",
                    "Limite giornaliero della prova AI raggiunto",
                    "Hai raggiunto il limite giornaliero di azioni AI gratuite. Riprova domani oppure collega una tua chiave API in Profilo."
            );
        }

        // Tetto una tantum per account
        if (wallet.spentMicros() + wallet.reservedMicros() + estimate > wallet.budgetMicros()) {
            throw trialBudgetExceeded();
        }

        // Lock 2 e 3: bucket globali UTC in ordine deterministico (day -> month)
        GlobalBucketRow dayBucket = lockOrCreateGlobalBucket(dayKey);
        GlobalBucketRow monthBucket = lockOrCreateGlobalBucket(monthKey);

        long globalDailyCap = cfg.globalDailyBudgetMicros();
        if (globalDailyCap > 0L && dayBucket.spentMicros() + dayBucket.reservedMicros() + estimate > globalDailyCap) {
            throw trialPaused();
        }
        long globalMonthlyCap = cfg.globalMonthlyBudgetMicros();
        if (globalMonthlyCap > 0L && monthBucket.spentMicros() + monthBucket.reservedMicros() + estimate > globalMonthlyCap) {
            throw trialPaused();
        }

        UUID reservationId = UUID.randomUUID();
        int ttlMinutes = Math.max(1, cfg.reservationTtlMinutes());
        jdbcTemplate.update(
                """
                INSERT INTO trial_ai_reservations (
                    id, wallet_id, user_id, day_bucket_key, month_bucket_key,
                    action, model, status, reserved_micros, expires_at, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
                """,
                reservationId,
                wallet.id(),
                userId,
                dayKey,
                monthKey,
                truncate(action, 32),
                model.id(),
                estimate,
                Timestamp.from(now.plus(Duration.ofMinutes(ttlMinutes))),
                Timestamp.from(now)
        );
        jdbcTemplate.update(
                """
                UPDATE trial_ai_wallets
                SET reserved_micros = reserved_micros + ?,
                    daily_window_day = ?,
                    daily_actions_used = ?
                WHERE id = ?
                """,
                estimate,
                Date.valueOf(utcDay),
                dailyUsed + 1,
                wallet.id()
        );
        jdbcTemplate.update(
                "UPDATE trial_ai_global_buckets SET reserved_micros = reserved_micros + ?, requests_count = requests_count + 1 WHERE bucket_key = ?",
                estimate,
                dayKey
        );
        jdbcTemplate.update(
                "UPDATE trial_ai_global_buckets SET reserved_micros = reserved_micros + ?, requests_count = requests_count + 1 WHERE bucket_key = ?",
                estimate,
                monthKey
        );
        return new BillingDtos.ReservationHandle(reservationId, wallet.id(), estimate);
    }

    /**
     * Chiusura idempotente di una prenotazione trial: gira sempre anche se il kill-switch è spento.
     * Ordine di lock: reservation -> wallet -> global(day) -> global(month).
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public long settleText(UUID reservationId, String modelId, int actualInputTokens, int actualOutputTokens, boolean succeeded) {
        Map<String, Object> res = lockReservation(reservationId);
        if (res == null || "settled".equals(res.get("status"))) {
            return 0L;
        }
        String effectiveModel = modelId != null && !modelId.isBlank() ? modelId : (String) res.get("model");
        long cost = computeTextCostMicros(effectiveModel, actualInputTokens, actualOutputTokens);
        UUID walletId = (UUID) res.get("wallet_id");
        String dayKey = (String) res.get("day_bucket_key");
        String monthKey = (String) res.get("month_bucket_key");
        long reservedMicros = ((Number) res.get("reserved_micros")).longValue();
        boolean wasOpen = "open".equals(res.get("status"));

        // Lock 2: wallet
        WalletRow wallet = lockWalletById(walletId);
        // Lock 3 e 4: bucket globali originali della prenotazione (anche a cavallo della mezzanotte UTC)
        lockOrCreateGlobalBucket(dayKey);
        lockOrCreateGlobalBucket(monthKey);

        int actionsDelta = (succeeded || cost > 0L) ? 1 : 0;
        boolean refundDailyAction = !succeeded
                && actualInputTokens <= 0
                && actualOutputTokens <= 0
                && wallet != null
                && wallet.dailyWindowDay() != null
                && dayKey.equals(dayBucketKey(wallet.dailyWindowDay()));

        if (wallet != null) {
            if (wasOpen) {
                jdbcTemplate.update(
                        """
                        UPDATE trial_ai_wallets
                        SET reserved_micros = GREATEST(0, reserved_micros - ?),
                            spent_micros = spent_micros + ?,
                            actions_count = actions_count + ?,
                            daily_actions_used = CASE WHEN ? THEN GREATEST(0, daily_actions_used - 1) ELSE daily_actions_used END
                        WHERE id = ?
                        """,
                        reservedMicros,
                        cost,
                        actionsDelta,
                        refundDailyAction,
                        walletId
                );
            } else {
                jdbcTemplate.update(
                        """
                        UPDATE trial_ai_wallets
                        SET spent_micros = spent_micros + ?,
                            actions_count = actions_count + ?,
                            daily_actions_used = CASE WHEN ? THEN GREATEST(0, daily_actions_used - 1) ELSE daily_actions_used END
                        WHERE id = ?
                        """,
                        cost,
                        actionsDelta,
                        refundDailyAction,
                        walletId
                );
            }
        }

        if (wasOpen) {
            jdbcTemplate.update(
                    "UPDATE trial_ai_global_buckets SET reserved_micros = GREATEST(0, reserved_micros - ?), spent_micros = spent_micros + ? WHERE bucket_key = ?",
                    reservedMicros,
                    cost,
                    dayKey
            );
            jdbcTemplate.update(
                    "UPDATE trial_ai_global_buckets SET reserved_micros = GREATEST(0, reserved_micros - ?), spent_micros = spent_micros + ? WHERE bucket_key = ?",
                    reservedMicros,
                    cost,
                    monthKey
            );
        } else {
            jdbcTemplate.update(
                    "UPDATE trial_ai_global_buckets SET spent_micros = spent_micros + ? WHERE bucket_key = ?",
                    cost,
                    dayKey
            );
            jdbcTemplate.update(
                    "UPDATE trial_ai_global_buckets SET spent_micros = spent_micros + ? WHERE bucket_key = ?",
                    cost,
                    monthKey
            );
        }

        jdbcTemplate.update(
                "UPDATE trial_ai_reservations SET status = 'settled', settled_at = ? WHERE id = ?",
                Timestamp.from(Instant.now(clock)),
                reservationId
        );
        return cost;
    }

    /**
     * Job di pulizia worker: rilascia sempre prenotazioni trial scadute, anche con kill-switch spento.
     */
    @Scheduled(fixedDelayString = "${ancora.billing.free-trial-ai.cleanup-delay-ms:300000}", initialDelay = 75_000L)
    @Transactional
    public int releaseExpiredReservations() {
        Instant now = Instant.now(clock);
        List<Map<String, Object>> expired = jdbcTemplate.queryForList(
                """
                SELECT id, wallet_id, day_bucket_key, month_bucket_key, reserved_micros
                FROM trial_ai_reservations
                WHERE status = 'open' AND expires_at <= ?
                ORDER BY created_at ASC
                LIMIT 500
                FOR UPDATE SKIP LOCKED
                """,
                Timestamp.from(now)
        );
        for (Map<String, Object> row : expired) {
            UUID walletId = (UUID) row.get("wallet_id");
            String dayKey = (String) row.get("day_bucket_key");
            String monthKey = (String) row.get("month_bucket_key");
            long reservedMicros = ((Number) row.get("reserved_micros")).longValue();

            // Ordine gerarchico fisso: reservation (già lockata) -> wallet -> day -> month
            jdbcTemplate.queryForList("SELECT id FROM trial_ai_wallets WHERE id = ? FOR UPDATE", walletId);
            jdbcTemplate.update(
                    "UPDATE trial_ai_wallets SET reserved_micros = GREATEST(0, reserved_micros - ?) WHERE id = ?",
                    reservedMicros,
                    walletId
            );
            lockOrCreateGlobalBucket(dayKey);
            lockOrCreateGlobalBucket(monthKey);
            jdbcTemplate.update(
                    "UPDATE trial_ai_global_buckets SET reserved_micros = GREATEST(0, reserved_micros - ?) WHERE bucket_key = ?",
                    reservedMicros,
                    dayKey
            );
            jdbcTemplate.update(
                    "UPDATE trial_ai_global_buckets SET reserved_micros = GREATEST(0, reserved_micros - ?) WHERE bucket_key = ?",
                    reservedMicros,
                    monthKey
            );
            jdbcTemplate.update("UPDATE trial_ai_reservations SET status = 'expired' WHERE id = ?", row.get("id"));
        }
        if (!expired.isEmpty()) {
            log.info("Released expired Trial AI reservations count={}", expired.size());
        }
        return expired.size();
    }

    // =========================================================================
    // GDPR (F-04): retention anti-abuso 365 giorni e purge automatico
    // =========================================================================

    /**
     * Acquisisce il lock sul wallet trial dell'utente prima del lock su {@code users}
     * per mantenere lo stesso ordine gerarchico di {@code reserveForTrial} (zero deadlock AB-BA).
     */
    public void lockWalletForUser(UUID userId) {
        jdbcTemplate.queryForList(
                "SELECT id FROM trial_ai_wallets WHERE user_id = ? ORDER BY id ASC FOR UPDATE",
                UUID.class,
                userId
        );
    }

    public void markWalletOrphanedOnAccountDeletion(UUID userId) {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        int retentionDays = cfg != null && cfg.retentionDays() > 0 ? cfg.retentionDays() : 365;
        Instant until = Instant.now(clock).plus(Duration.ofDays(retentionDays));
        jdbcTemplate.update(
                "UPDATE trial_ai_wallets SET retention_until = ? WHERE user_id = ?",
                Timestamp.from(until),
                userId
        );
    }

    /** Rimuove i wallet orfani oltre la finestra di retention GDPR (gira sempre, anche a flag spento). */
    @Transactional
    public int purgeExpiredOrphanWallets(Instant now) {
        int deleted = jdbcTemplate.update(
                """
                DELETE FROM trial_ai_wallets w
                WHERE w.user_id IS NULL
                  AND w.retention_until IS NOT NULL
                  AND w.retention_until <= ?
                  AND NOT EXISTS (
                      SELECT 1 FROM trial_ai_reservations r
                      WHERE r.wallet_id = w.id AND r.status = 'open'
                  )
                """,
                Timestamp.from(now)
        );
        if (deleted > 0) {
            log.info("Purged expired orphan Trial AI wallets count={}", deleted);
        }
        return deleted;
    }

    // =========================================================================
    // Metriche aggregate Admin (F-193, F-94)
    // =========================================================================

    @Transactional(readOnly = true)
    public long trialUsersCount() {
        Long val = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM trial_ai_wallets WHERE actions_count > 0 OR spent_micros > 0",
                Long.class
        );
        return val != null ? val : 0L;
    }

    @Transactional(readOnly = true)
    public long todayTrialAiSpendMicros() {
        Instant startOfUtcDay = LocalDate.ofInstant(Instant.now(clock), ZoneOffset.UTC)
                .atStartOfDay(ZoneOffset.UTC)
                .toInstant();
        return totalTrialSpentMicrosSince(startOfUtcDay);
    }

    @Transactional(readOnly = true)
    public long monthlyTrialAiSpendMicros() {
        return totalTrialSpentMicrosSince(Instant.now(clock).minus(Duration.ofDays(30)));
    }

    @Transactional(readOnly = true)
    public long totalTrialSpentMicrosSince(Instant since) {
        Long val = jdbcTemplate.queryForObject(
                "SELECT COALESCE(SUM(estimated_cost_micros), 0) FROM ai_requests WHERE billing_source = 'free_trial' AND created_at >= ?",
                Long.class,
                Timestamp.from(since)
        );
        return val != null ? val : 0L;
    }

    // =========================================================================
    // Helper interni
    // =========================================================================

    private boolean isGlobalCapReached(LocalDate utcDay, long probeMicros) {
        BillingProperties.FreeTrialAi cfg = properties.freeTrialAi();
        if (cfg == null) {
            return true;
        }
        long dailyCap = cfg.globalDailyBudgetMicros();
        if (dailyCap > 0L) {
            GlobalBucketRow day = findGlobalBucket(dayBucketKey(utcDay)).orElse(null);
            if (day != null && day.spentMicros() + day.reservedMicros() + probeMicros > dailyCap) {
                return true;
            }
        }
        long monthlyCap = cfg.globalMonthlyBudgetMicros();
        if (monthlyCap > 0L) {
            GlobalBucketRow month = findGlobalBucket(monthBucketKey(utcDay)).orElse(null);
            if (month != null && month.spentMicros() + month.reservedMicros() + probeMicros > monthlyCap) {
                return true;
            }
        }
        return false;
    }

    private WalletRow lockOrCreateWallet(UUID userId, String emailHmac, long initialBudgetMicros) {
        jdbcTemplate.update(
                """
                INSERT INTO trial_ai_wallets (id, user_id, email_hmac, budget_micros)
                VALUES (?, ?, ?, ?)
                ON CONFLICT (email_hmac) DO NOTHING
                """,
                UUID.randomUUID(),
                userId,
                emailHmac,
                Math.max(0L, initialBudgetMicros)
        );
        List<WalletRow> rows = jdbcTemplate.query(
                "SELECT * FROM trial_ai_wallets WHERE email_hmac = ? FOR UPDATE",
                (rs, n) -> mapWallet(rs),
                emailHmac
        );
        return rows.getFirst();
    }

    private Optional<WalletRow> findWalletByHmac(String emailHmac) {
        List<WalletRow> rows = jdbcTemplate.query(
                "SELECT * FROM trial_ai_wallets WHERE email_hmac = ?",
                (rs, n) -> mapWallet(rs),
                emailHmac
        );
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    private WalletRow lockWalletById(UUID walletId) {
        List<WalletRow> rows = jdbcTemplate.query(
                "SELECT * FROM trial_ai_wallets WHERE id = ? FOR UPDATE",
                (rs, n) -> mapWallet(rs),
                walletId
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private GlobalBucketRow lockOrCreateGlobalBucket(String bucketKey) {
        jdbcTemplate.update(
                "INSERT INTO trial_ai_global_buckets (bucket_key) VALUES (?) ON CONFLICT (bucket_key) DO NOTHING",
                bucketKey
        );
        List<GlobalBucketRow> rows = jdbcTemplate.query(
                "SELECT bucket_key, spent_micros, reserved_micros, requests_count FROM trial_ai_global_buckets WHERE bucket_key = ? FOR UPDATE",
                (rs, n) -> new GlobalBucketRow(
                        rs.getString("bucket_key"),
                        rs.getLong("spent_micros"),
                        rs.getLong("reserved_micros"),
                        rs.getInt("requests_count")
                ),
                bucketKey
        );
        return rows.getFirst();
    }

    private Optional<GlobalBucketRow> findGlobalBucket(String bucketKey) {
        List<GlobalBucketRow> rows = jdbcTemplate.query(
                "SELECT bucket_key, spent_micros, reserved_micros, requests_count FROM trial_ai_global_buckets WHERE bucket_key = ?",
                (rs, n) -> new GlobalBucketRow(
                        rs.getString("bucket_key"),
                        rs.getLong("spent_micros"),
                        rs.getLong("reserved_micros"),
                        rs.getInt("requests_count")
                ),
                bucketKey
        );
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    private Map<String, Object> lockReservation(UUID reservationId) {
        if (reservationId == null) {
            return null;
        }
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT wallet_id, day_bucket_key, month_bucket_key, model, status, reserved_micros FROM trial_ai_reservations WHERE id = ? FOR UPDATE",
                reservationId
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private static WalletRow mapWallet(ResultSet rs) throws SQLException {
        Date dailyDate = rs.getDate("daily_window_day");
        return new WalletRow(
                rs.getObject("id", UUID.class),
                rs.getObject("user_id", UUID.class),
                rs.getLong("budget_micros"),
                rs.getLong("spent_micros"),
                rs.getLong("reserved_micros"),
                rs.getInt("actions_count"),
                dailyDate != null ? dailyDate.toLocalDate() : null,
                rs.getInt("daily_actions_used")
        );
    }

    public static String dayBucketKey(LocalDate utcDay) {
        return "day:" + utcDay;
    }

    public static String monthBucketKey(LocalDate utcDay) {
        return "month:" + YearMonth.from(utcDay);
    }

    private static ApiProblemException trialBudgetExceeded() {
        return new ApiProblemException(
                HttpStatus.PAYMENT_REQUIRED,
                "trial-ai-budget-exceeded",
                "Prova AI gratuita completata",
                "Hai esaurito i crediti AI di prova gratuiti. Collega una tua chiave API in Profilo oppure passa al Piano Pro.",
                Map.of("resource", "trial_text")
        );
    }

    private static ApiProblemException trialPaused() {
        return new ApiProblemException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "trial-ai-paused",
                "Prova AI temporaneamente in pausa",
                "I crediti AI di prova gratuiti hanno raggiunto il tetto giornaliero o mensile della piattaforma. Riprova domani oppure collega una tua chiave API in Profilo."
        );
    }

    private static ApiProblemException modelNotAllowed() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "trial-model-not-allowed",
                "Modello non incluso nella prova gratuita",
                "Scegli uno dei modelli leggeri inclusi nella prova gratuita oppure collega una tua chiave API in Profilo."
        );
    }

    private static ApiProblemException trialNotApplicable() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "trial-not-applicable",
                "Prova AI non applicabile",
                "I crediti di prova gratuiti sono riservati agli account Free senza chiave API personale."
        );
    }

    private static ApiProblemException emailNotVerifiedForTrial() {
        return new ApiProblemException(
                HttpStatus.FORBIDDEN,
                "email-not-verified",
                "Email non verificata",
                "Conferma il tuo indirizzo email per attivare i crediti AI di prova gratuiti."
        );
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return "";
        }
        return value.length() <= max ? value : value.substring(0, max);
    }

    private record WalletRow(
            UUID id,
            UUID userId,
            long budgetMicros,
            long spentMicros,
            long reservedMicros,
            int actionsCount,
            LocalDate dailyWindowDay,
            int dailyActionsUsed
    ) {
    }

    private record GlobalBucketRow(
            String bucketKey,
            long spentMicros,
            long reservedMicros,
            int requestsCount
    ) {
    }
}
