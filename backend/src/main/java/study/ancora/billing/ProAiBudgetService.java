package study.ancora.billing;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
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
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.error.ApiProblemException;
import study.ancora.media.MediaProperties;

/**
 * Portafoglio AI mensile incluso nel Pro (docs/pro.md §4.2.6): ciclo rolling di 30 giorni,
 * prenotazione atomica pre-volo e chiusura post-volo in transazioni indipendenti (REQUIRES_NEW)
 * con lock di riga sul ciclo, limite di richieste testuali simultanee per utente, whitelist
 * server-side dei modelli e prezzi calcolati esclusivamente lato server.
 * Importi in micro-USD interi (1 USD = 1_000_000).
 */
@Service
public class ProAiBudgetService {

    public static final String ACTION_TRANSCRIBE = "transcribe";
    private static final Logger log = LoggerFactory.getLogger(ProAiBudgetService.class);

    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final BillingProperties properties;
    private final BillingEntitlementService entitlementService;
    private final MediaProperties mediaProperties;
    private final Clock clock;

    public ProAiBudgetService(
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            BillingProperties properties,
            BillingEntitlementService entitlementService,
            MediaProperties mediaProperties,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.properties = properties;
        this.entitlementService = entitlementService;
        this.mediaProperties = mediaProperties;
        this.clock = clock;
    }

    private record CycleWindow(Instant start, Instant end) {
    }

    private record CycleRow(
            UUID id,
            long budgetMicros,
            long spentMicros,
            long reservedMicros,
            int transcribeLimit,
            int transcribeUsed,
            int transcribeReserved,
            Instant periodStart,
            Instant periodEnd
    ) {
    }

    // =========================================================================
    // Configurazione, whitelist e prezzi server-side
    // =========================================================================

    public boolean textCreditsConfigured() {
        return properties.proAi().textCreditsConfigured();
    }

    public boolean transcriptionCreditsConfigured() {
        return properties.proAi().transcriptionCreditsConfigured();
    }

    public String masterOpenRouterKey() {
        return properties.proAi().openrouterApiKey().trim();
    }

    public String masterOpenAiKey() {
        return properties.proAi().openaiApiKey().trim();
    }

    public List<BillingProperties.ProModel> proModels() {
        return properties.proAi().effectiveModels();
    }

    public Optional<BillingProperties.ProModel> findProModel(String modelId) {
        if (modelId == null || modelId.isBlank()) {
            return Optional.empty();
        }
        String wanted = modelId.trim();
        return proModels().stream().filter(m -> m.id().equals(wanted)).findFirst();
    }

    /**
     * Modello Pro effettivo: quello richiesto se in whitelist (altrimenti 400), poi quello predefinito
     * dell'utente, poi il predefinito di configurazione, infine il primo della whitelist.
     */
    public String resolveProModel(String requestedModel, String userDefaultModel) {
        if (requestedModel != null && !requestedModel.isBlank()) {
            return findProModel(requestedModel)
                    .map(BillingProperties.ProModel::id)
                    .orElseThrow(ProAiBudgetService::modelNotAllowed);
        }
        return findProModel(userDefaultModel)
                .or(() -> findProModel(properties.proAi().defaultModel()))
                .map(BillingProperties.ProModel::id)
                .orElse(proModels().getFirst().id());
    }

    public long computeTextCostMicros(String modelId, int inputTokens, int outputTokens) {
        BillingProperties.ProModel model = findProModel(modelId)
                .orElseGet(() -> proModels().stream()
                        .max((a, b) -> a.outputPerMillionUsd().compareTo(b.outputPerMillionUsd()))
                        .orElseThrow());
        // prezzo USD per 1M token == micro-USD per singolo token
        BigDecimal cost = model.inputPerMillionUsd().multiply(BigDecimal.valueOf(Math.max(0, inputTokens)))
                .add(model.outputPerMillionUsd().multiply(BigDecimal.valueOf(Math.max(0, outputTokens))));
        return cost.setScale(0, RoundingMode.CEILING).longValueExact();
    }

    public long computeAudioCostMicros(int audioSeconds) {
        BigDecimal perMinute = mediaProperties.transcribeCostPerMinuteUsd();
        BigDecimal micros = perMinute.multiply(BigDecimal.valueOf(1_000_000L))
                .multiply(BigDecimal.valueOf(Math.max(0, audioSeconds)))
                .divide(BigDecimal.valueOf(60L), 0, RoundingMode.CEILING);
        return micros.longValueExact();
    }

    // =========================================================================
    // Snapshot del portafoglio (solo lettura: sicuro anche dentro transazioni readOnly)
    // =========================================================================

    public BillingDtos.ProAiBudgetDto getSnapshot(UUID userId) {
        UserEntity user = userRepository.findById(userId).orElse(null);
        boolean textConfigured = textCreditsConfigured();
        boolean transcriptionConfigured = transcriptionCreditsConfigured();
        if (user == null || !entitlementService.isEffectivePro(user)) {
            return BillingDtos.ProAiBudgetDto.inactive(textConfigured, transcriptionConfigured);
        }
        CycleWindow window = currentWindow(userId);
        CycleRow cycle = findCycle(userId, window.start()).orElse(null);
        long budget = cycle != null ? cycle.budgetMicros() : properties.proAi().monthlyBudgetMicros();
        long spent = cycle != null ? cycle.spentMicros() : 0L;
        long reserved = cycle != null ? cycle.reservedMicros() : 0L;
        int limitSecs = cycle != null ? cycle.transcribeLimit() : transcribeLimitSeconds();
        int usedSecs = cycle != null ? cycle.transcribeUsed() : 0;
        long remaining = Math.max(0L, budget - spent - reserved);
        int usedPercent = budget <= 0 ? 100 : (int) Math.min(100L, Math.round(((spent + reserved) * 100.0) / budget));
        int limitMin = limitSecs / 60;
        int usedMin = (int) Math.ceil(usedSecs / 60.0);
        return new BillingDtos.ProAiBudgetDto(
                true,
                textConfigured,
                transcriptionConfigured,
                budget,
                spent,
                reserved,
                remaining,
                usedPercent,
                limitMin,
                usedMin,
                Math.max(0, limitMin - usedMin),
                window.start(),
                window.end(),
                remaining <= 0L
        );
    }

    // =========================================================================
    // Prenotazioni e chiusure (transazioni indipendenti)
    // =========================================================================

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public BillingDtos.ReservationHandle reserveForText(
            UUID userId,
            String action,
            String modelId,
            int estimatedInputTokens,
            int estimatedOutputTokens
    ) {
        requireEffectivePro(userId);
        if (!textCreditsConfigured()) {
            throw unavailable();
        }
        BillingProperties.ProModel model = findProModel(modelId).orElseThrow(ProAiBudgetService::modelNotAllowed);
        long estimate = computeTextCostMicros(model.id(), estimatedInputTokens, estimatedOutputTokens);
        Instant now = Instant.now(clock);
        CycleRow cycle = lockCurrentCycle(userId);

        Integer openText = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*) FROM pro_ai_reservations
                WHERE user_id = ? AND status = 'open' AND action <> 'transcribe' AND expires_at > ?
                """,
                Integer.class,
                userId,
                Timestamp.from(now)
        );
        if (openText != null && openText >= Math.max(1, properties.proAi().maxConcurrentRequestsPerUser())) {
            throw new ApiProblemException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "pro-ai-concurrency-limit",
                    "Troppe richieste AI simultanee",
                    "Attendi che finisca una delle richieste AI in corso prima di avviarne un'altra."
            );
        }
        if (cycle.spentMicros() + cycle.reservedMicros() + estimate > cycle.budgetMicros()) {
            throw budgetExceeded(cycle.periodEnd(), "text");
        }

        UUID reservationId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO pro_ai_reservations (id, cycle_id, user_id, action, model, status, reserved_micros, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)
                """,
                reservationId,
                cycle.id(),
                userId,
                truncate(action, 32),
                model.id(),
                estimate,
                Timestamp.from(now.plus(Duration.ofMinutes(properties.proAi().reservationTtlMinutes()))),
                Timestamp.from(now)
        );
        jdbcTemplate.update(
                "UPDATE pro_ai_credit_cycles SET reserved_micros = reserved_micros + ? WHERE id = ?",
                estimate,
                cycle.id()
        );
        return new BillingDtos.ReservationHandle(reservationId, cycle.id(), estimate);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public BillingDtos.ReservationHandle reserveForTranscription(UUID userId, UUID jobId, int estimatedAudioSeconds) {
        requireEffectivePro(userId);
        if (!transcriptionCreditsConfigured()) {
            throw unavailable();
        }
        int seconds = Math.max(1, estimatedAudioSeconds);
        long estimate = computeAudioCostMicros(seconds);
        Instant now = Instant.now(clock);
        CycleRow cycle = lockCurrentCycle(userId);

        if (cycle.transcribeUsed() + cycle.transcribeReserved() + seconds > cycle.transcribeLimit()) {
            throw budgetExceeded(cycle.periodEnd(), "transcription");
        }
        if (cycle.spentMicros() + cycle.reservedMicros() + estimate > cycle.budgetMicros()) {
            throw budgetExceeded(cycle.periodEnd(), "transcription");
        }

        UUID reservationId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO pro_ai_reservations (
                    id, cycle_id, user_id, job_id, action, status, reserved_micros, reserved_transcribe_secs, expires_at, created_at
                )
                VALUES (?, ?, ?, ?, 'transcribe', 'open', ?, ?, ?, ?)
                """,
                reservationId,
                cycle.id(),
                userId,
                jobId,
                estimate,
                seconds,
                Timestamp.from(now.plus(Duration.ofMinutes(properties.proAi().transcriptionReservationTtlMinutes()))),
                Timestamp.from(now)
        );
        jdbcTemplate.update(
                """
                UPDATE pro_ai_credit_cycles
                SET reserved_micros = reserved_micros + ?, transcribe_seconds_reserved = transcribe_seconds_reserved + ?
                WHERE id = ?
                """,
                estimate,
                seconds,
                cycle.id()
        );
        return new BillingDtos.ReservationHandle(reservationId, cycle.id(), estimate);
    }

    /** Collega una prenotazione di trascrizione al job appena accodato (stessa transazione del job). */
    public void attachJob(UUID reservationId, UUID jobId) {
        jdbcTemplate.update("UPDATE pro_ai_reservations SET job_id = ? WHERE id = ?", jobId, reservationId);
    }

    /**
     * Chiusura idempotente di una prenotazione testuale: addebita il costo reale calcolato lato server.
     * Se la prenotazione era già scaduta (rilasciata dal job di pulizia) il costo reale viene comunque
     * contabilizzato senza toccare le riserve già liberate.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public long settleText(UUID reservationId, String modelId, int actualInputTokens, int actualOutputTokens, boolean succeeded) {
        Map<String, Object> res = lockReservation(reservationId);
        if (res == null || "settled".equals(res.get("status"))) {
            return 0L;
        }
        String effectiveModel = modelId != null && !modelId.isBlank() ? modelId : (String) res.get("model");
        long cost = computeTextCostMicros(effectiveModel, actualInputTokens, actualOutputTokens);
        UUID cycleId = (UUID) res.get("cycle_id");
        long reservedMicros = ((Number) res.get("reserved_micros")).longValue();
        jdbcTemplate.queryForList("SELECT id FROM pro_ai_credit_cycles WHERE id = ? FOR UPDATE", cycleId);
        if ("open".equals(res.get("status"))) {
            jdbcTemplate.update(
                    """
                    UPDATE pro_ai_credit_cycles
                    SET reserved_micros = GREATEST(0, reserved_micros - ?), spent_micros = spent_micros + ?
                    WHERE id = ?
                    """,
                    reservedMicros,
                    cost,
                    cycleId
            );
        } else {
            jdbcTemplate.update("UPDATE pro_ai_credit_cycles SET spent_micros = spent_micros + ? WHERE id = ?", cost, cycleId);
        }
        jdbcTemplate.update(
                "UPDATE pro_ai_reservations SET status = 'settled', settled_at = ? WHERE id = ?",
                Timestamp.from(Instant.now(clock)),
                reservationId
        );
        if (!succeeded && cost > 0) {
            log.info("Settled non-successful Pro AI reservation with partial cost");
        }
        return cost;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public long settleTranscription(UUID reservationId, int actualAudioSeconds, boolean succeeded) {
        Map<String, Object> res = lockReservation(reservationId);
        if (res == null || "settled".equals(res.get("status"))) {
            return 0L;
        }
        int seconds = succeeded ? Math.max(0, actualAudioSeconds) : 0;
        long cost = succeeded ? computeAudioCostMicros(seconds) : 0L;
        UUID cycleId = (UUID) res.get("cycle_id");
        long reservedMicros = ((Number) res.get("reserved_micros")).longValue();
        int reservedSecs = ((Number) res.get("reserved_transcribe_secs")).intValue();
        jdbcTemplate.queryForList("SELECT id FROM pro_ai_credit_cycles WHERE id = ? FOR UPDATE", cycleId);
        if ("open".equals(res.get("status"))) {
            jdbcTemplate.update(
                    """
                    UPDATE pro_ai_credit_cycles
                    SET reserved_micros = GREATEST(0, reserved_micros - ?),
                        transcribe_seconds_reserved = GREATEST(0, transcribe_seconds_reserved - ?),
                        spent_micros = spent_micros + ?,
                        transcribe_seconds_used = transcribe_seconds_used + ?
                    WHERE id = ?
                    """,
                    reservedMicros,
                    reservedSecs,
                    cost,
                    seconds,
                    cycleId
            );
        } else {
            jdbcTemplate.update(
                    "UPDATE pro_ai_credit_cycles SET spent_micros = spent_micros + ?, transcribe_seconds_used = transcribe_seconds_used + ? WHERE id = ?",
                    cost,
                    seconds,
                    cycleId
            );
        }
        jdbcTemplate.update(
                "UPDATE pro_ai_reservations SET status = 'settled', settled_at = ? WHERE id = ?",
                Timestamp.from(Instant.now(clock)),
                reservationId
        );
        return cost;
    }

    /** Prenotazione di trascrizione ancora aperta collegata al job di un documento (worker). */
    public Optional<UUID> findOpenTranscriptionReservation(UUID documentId) {
        List<UUID> rows = jdbcTemplate.queryForList(
                """
                SELECT r.id FROM pro_ai_reservations r
                JOIN jobs j ON j.id = r.job_id
                WHERE j.document_id = ? AND r.action = 'transcribe' AND r.status = 'open'
                ORDER BY r.created_at DESC
                LIMIT 1
                """,
                UUID.class,
                documentId
        );
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    @Scheduled(fixedDelayString = "${ancora.billing.pro-ai.cleanup-delay-ms:300000}", initialDelay = 60_000L)
    @Transactional
    public int releaseExpiredReservations() {
        Instant now = Instant.now(clock);
        List<Map<String, Object>> expired = jdbcTemplate.queryForList(
                """
                SELECT id, cycle_id, reserved_micros, reserved_transcribe_secs
                FROM pro_ai_reservations
                WHERE status = 'open' AND expires_at <= ?
                ORDER BY created_at ASC
                LIMIT 500
                FOR UPDATE SKIP LOCKED
                """,
                Timestamp.from(now)
        );
        for (Map<String, Object> row : expired) {
            jdbcTemplate.update(
                    """
                    UPDATE pro_ai_credit_cycles
                    SET reserved_micros = GREATEST(0, reserved_micros - ?),
                        transcribe_seconds_reserved = GREATEST(0, transcribe_seconds_reserved - ?)
                    WHERE id = ?
                    """,
                    ((Number) row.get("reserved_micros")).longValue(),
                    ((Number) row.get("reserved_transcribe_secs")).intValue(),
                    row.get("cycle_id")
            );
            jdbcTemplate.update("UPDATE pro_ai_reservations SET status = 'expired' WHERE id = ?", row.get("id"));
        }
        if (!expired.isEmpty()) {
            log.info("Released expired Pro AI reservations count={}", expired.size());
        }
        return expired.size();
    }

    @Transactional(readOnly = true)
    public long totalSpentMicrosSince(Instant since) {
        Long total = jdbcTemplate.queryForObject(
                "SELECT COALESCE(SUM(estimated_cost_micros), 0) FROM ai_requests WHERE billing_source = 'pro_included' AND created_at >= ?",
                Long.class,
                Timestamp.from(since)
        );
        return total != null ? total : 0L;
    }

    // =========================================================================
    // Helper interni
    // =========================================================================

    private void requireEffectivePro(UUID userId) {
        UserEntity user = userRepository.findById(userId).orElse(null);
        if (user == null || !entitlementService.isEffectivePro(user)) {
            throw new ApiProblemException(
                    HttpStatus.PAYMENT_REQUIRED,
                    "pro-plan-required",
                    "Piano Pro richiesto",
                    "I crediti AI inclusi sono disponibili solo con il Piano Pro o il Pass Sessione attivo."
            );
        }
    }

    private CycleWindow currentWindow(UUID userId) {
        Instant now = Instant.now(clock);
        Instant anchor = entitlementService.currentCycleAnchor(userId);
        Duration cycle = Duration.ofDays(Math.max(1, properties.proAi().cycleDays()));
        long elapsed = Math.max(0L, Duration.between(anchor, now).toMillis());
        long index = elapsed / cycle.toMillis();
        Instant start = anchor.plusMillis(index * cycle.toMillis());
        return new CycleWindow(start, start.plus(cycle));
    }

    private CycleRow lockCurrentCycle(UUID userId) {
        CycleWindow window = currentWindow(userId);
        jdbcTemplate.update(
                """
                INSERT INTO pro_ai_credit_cycles (id, user_id, period_start, period_end, budget_micros, transcribe_seconds_limit)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, period_start) DO NOTHING
                """,
                UUID.randomUUID(),
                userId,
                Timestamp.from(window.start()),
                Timestamp.from(window.end()),
                Math.max(0L, properties.proAi().monthlyBudgetMicros()),
                transcribeLimitSeconds()
        );
        List<CycleRow> rows = jdbcTemplate.query(
                "SELECT * FROM pro_ai_credit_cycles WHERE user_id = ? AND period_start = ? FOR UPDATE",
                (rs, n) -> mapCycle(rs),
                userId,
                Timestamp.from(window.start())
        );
        return rows.getFirst();
    }

    private Optional<CycleRow> findCycle(UUID userId, Instant periodStart) {
        List<CycleRow> rows = jdbcTemplate.query(
                "SELECT * FROM pro_ai_credit_cycles WHERE user_id = ? AND period_start = ?",
                (rs, n) -> mapCycle(rs),
                userId,
                Timestamp.from(periodStart)
        );
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    private Map<String, Object> lockReservation(UUID reservationId) {
        if (reservationId == null) {
            return null;
        }
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT cycle_id, model, status, reserved_micros, reserved_transcribe_secs FROM pro_ai_reservations WHERE id = ? FOR UPDATE",
                reservationId
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private int transcribeLimitSeconds() {
        return Math.max(0, properties.proAi().monthlyTranscribeMinutes()) * 60;
    }

    private static CycleRow mapCycle(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new CycleRow(
                rs.getObject("id", UUID.class),
                rs.getLong("budget_micros"),
                rs.getLong("spent_micros"),
                rs.getLong("reserved_micros"),
                rs.getInt("transcribe_seconds_limit"),
                rs.getInt("transcribe_seconds_used"),
                rs.getInt("transcribe_seconds_reserved"),
                rs.getObject("period_start", OffsetDateTime.class).toInstant(),
                rs.getObject("period_end", OffsetDateTime.class).toInstant()
        );
    }

    private static ApiProblemException budgetExceeded(Instant periodEnd, String resource) {
        return new ApiProblemException(
                HttpStatus.PAYMENT_REQUIRED,
                "pro-ai-budget-exceeded",
                "Crediti AI del mese esauriti",
                "Hai esaurito i crediti AI inclusi per questo ciclo. Si rinnovano automaticamente il "
                        + periodEnd + "; nel frattempo puoi collegare una tua chiave API (BYOK) in Profilo.",
                Map.of("periodEnd", periodEnd.toString(), "resource", resource)
        );
    }

    private static ApiProblemException modelNotAllowed() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "pro-model-not-allowed",
                "Modello non incluso nel Pro",
                "Questo modello non fa parte dei modelli inclusi nel Piano Pro: scegline uno dalla lista curata o usa una tua chiave API."
        );
    }

    private static ApiProblemException unavailable() {
        return new ApiProblemException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "pro-ai-unavailable",
                "Crediti AI Pro non disponibili",
                "I crediti AI inclusi non sono momentaneamente disponibili. Puoi usare una tua chiave API (BYOK)."
        );
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return "unknown";
        }
        String v = value.trim().toLowerCase(Locale.ROOT);
        return v.length() <= max ? v : v.substring(0, max);
    }
}
