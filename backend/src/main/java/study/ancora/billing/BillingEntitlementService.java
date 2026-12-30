package study.ancora.billing;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.admin.AdminProperties;
import study.ancora.common.error.ApiProblemException;
import study.ancora.mail.EmailService;

/**
 * Unica sorgente di verità per piano effettivo, quote storage e scadenze (docs/pro.md §4.2.4).
 * Il piano dell'utente è sempre ricalcolato da billing_subscriptions con precedenza deterministica
 * (admin_comp > pro_annual > pro_monthly > session_pass_90d); al downgrade Pro → Free nessun contenuto
 * viene bloccato e l'inattività F-08 viene azzerata per evitare avvisi o rimozioni immediate.
 */
@Service
public class BillingEntitlementService {

    private static final Logger log = LoggerFactory.getLogger(BillingEntitlementService.class);
    private static final DateTimeFormatter DATE_LABEL = DateTimeFormatter.ofPattern("dd/MM/yyyy")
            .withZone(ZoneId.of("Europe/Rome"));
    private static final Set<String> CANCELLABLE_STATUSES = Set.of(
            BillingPlans.STATUS_ACTIVE, BillingPlans.STATUS_TRIALING, BillingPlans.STATUS_PAST_DUE, BillingPlans.STATUS_PAUSED
    );

    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final BillingProperties properties;
    private final BillingProvider billingProvider;
    private final EmailService emailService;
    private final AdminProperties adminProperties;
    private final Clock clock;

    public BillingEntitlementService(
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            BillingProperties properties,
            BillingProvider billingProvider,
            EmailService emailService,
            AdminProperties adminProperties,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.properties = properties;
        this.billingProvider = billingProvider;
        this.emailService = emailService;
        this.adminProperties = adminProperties;
        this.clock = clock;
    }

    public record SubscriptionRow(
            UUID id,
            UUID userId,
            String provider,
            String externalCustomerId,
            String externalSubscriptionId,
            String externalTransactionId,
            String priceId,
            String planTier,
            String status,
            boolean cancelAtPeriodEnd,
            Instant currentPeriodStart,
            Instant currentPeriodEnd,
            Instant pastDueSince,
            Instant canceledAt,
            Instant lastEventOccurredAt,
            Instant createdAt
    ) {
        public boolean recurring() {
            return externalSubscriptionId != null && !externalSubscriptionId.isBlank();
        }
    }

    /** Entitlement in vigore: expiresAt null = senza scadenza (ricorrente attivo o grant illimitato). */
    public record ActiveEntitlement(SubscriptionRow row, Instant expiresAt) {
    }

    // =========================================================================
    // Letture del piano effettivo e delle quote
    // =========================================================================

    public boolean isEffectivePro(UserEntity user) {
        if (user == null || !BillingPlans.PLAN_PRO.equalsIgnoreCase(user.getPlan())) {
            return false;
        }
        Instant expires = user.getPlanExpiresAt();
        return expires == null || expires.isAfter(Instant.now(clock));
    }

    @Transactional(readOnly = true)
    public boolean isEffectivePro(UUID userId) {
        return userRepository.findById(userId).map(this::isEffectivePro).orElse(false);
    }

    public String effectivePlan(UserEntity user) {
        return isEffectivePro(user) ? BillingPlans.PLAN_PRO : BillingPlans.PLAN_FREE;
    }

    public String effectiveTier(UserEntity user) {
        if (!isEffectivePro(user)) {
            return BillingPlans.TIER_FREE;
        }
        String tier = user.getPlanTier();
        return tier == null || BillingPlans.TIER_FREE.equals(tier) ? BillingPlans.TIER_ADMIN_COMP : tier;
    }

    public long docsQuotaBytes(UserEntity user) {
        return isEffectivePro(user) ? properties.proDocsQuotaBytes() : properties.freeDocsQuotaBytes();
    }

    public long videoQuotaBytes(UserEntity user) {
        return isEffectivePro(user) ? properties.proVideoQuotaBytes() : properties.freeVideoQuotaBytes();
    }

    public boolean proAiAvailable(UserEntity user) {
        return isEffectivePro(user) && properties.proAi().textCreditsConfigured();
    }

    public boolean proTranscriptionAvailable(UserEntity user) {
        return isEffectivePro(user) && properties.proAi().transcriptionCreditsConfigured();
    }

    public List<SubscriptionRow> listSubscriptions(UUID userId) {
        return jdbcTemplate.query(
                "SELECT * FROM billing_subscriptions WHERE user_id = ? ORDER BY created_at ASC",
                BillingEntitlementService::mapRow,
                userId
        );
    }

    public List<ActiveEntitlement> activeEntitlements(UUID userId) {
        Instant now = Instant.now(clock);
        List<ActiveEntitlement> out = new ArrayList<>();
        for (SubscriptionRow row : listSubscriptions(userId)) {
            ActiveEntitlement ent = evaluate(row, now);
            if (ent != null) {
                out.add(ent);
            }
        }
        return out;
    }

    /** Entitlement principale da mostrare in UI: precedenza tier, poi quello già iniziato. */
    public Optional<ActiveEntitlement> primaryEntitlement(UUID userId) {
        Instant now = Instant.now(clock);
        return activeEntitlements(userId).stream()
                .min((a, b) -> {
                    int byTier = Integer.compare(
                            BillingPlans.precedenceRank(a.row().planTier()),
                            BillingPlans.precedenceRank(b.row().planTier()));
                    if (byTier != 0) {
                        return byTier;
                    }
                    boolean aStarted = !a.row().currentPeriodStart().isAfter(now);
                    boolean bStarted = !b.row().currentPeriodStart().isAfter(now);
                    if (aStarted != bStarted) {
                        return aStarted ? -1 : 1;
                    }
                    return a.row().currentPeriodStart().compareTo(b.row().currentPeriodStart());
                });
    }

    /**
     * Ancora del ciclo AI rolling di 30 giorni: inizio del periodo dell'entitlement in vigore.
     * Per account Pro legacy senza riga sorgente si usa l'epoca Unix (finestre fisse di 30 giorni).
     */
    public Instant currentCycleAnchor(UUID userId) {
        Instant now = Instant.now(clock);
        return primaryEntitlement(userId)
                .map(ent -> ent.row().currentPeriodStart().isAfter(now) ? now : ent.row().currentPeriodStart())
                .orElse(Instant.EPOCH);
    }

    // =========================================================================
    // Ricalcolo del piano (sorgente di verità: billing_subscriptions)
    // =========================================================================

    @Transactional
    public BillingDtos.PlanTransition recomputeUserPlan(UUID userId) {
        UserEntity user = userRepository.findById(userId).orElse(null);
        if (user == null) {
            return new BillingDtos.PlanTransition(userId, BillingPlans.PLAN_FREE, BillingPlans.PLAN_FREE,
                    BillingPlans.TIER_FREE, BillingPlans.TIER_FREE, null);
        }
        String previousPlan = effectivePlan(user);
        String previousTier = effectiveTier(user);
        Instant now = Instant.now(clock);

        List<ActiveEntitlement> active = activeEntitlements(userId);
        String newPlan;
        String newTier;
        Instant expiresAt;
        if (active.isEmpty()) {
            newPlan = BillingPlans.PLAN_FREE;
            newTier = BillingPlans.TIER_FREE;
            expiresAt = null;
        } else {
            newPlan = BillingPlans.PLAN_PRO;
            newTier = active.stream()
                    .map(ent -> ent.row().planTier())
                    .min((a, b) -> Integer.compare(BillingPlans.precedenceRank(a), BillingPlans.precedenceRank(b)))
                    .orElse(BillingPlans.TIER_ADMIN_COMP);
            boolean unbounded = active.stream().anyMatch(ent -> ent.expiresAt() == null);
            expiresAt = unbounded
                    ? null
                    : active.stream().map(ActiveEntitlement::expiresAt).max(Instant::compareTo).orElse(null);
        }

        user.setPlan(newPlan);
        user.setPlanTier(newTier);
        user.setPlanExpiresAt(expiresAt);
        if (BillingPlans.PLAN_PRO.equals(previousPlan) && BillingPlans.PLAN_FREE.equals(newPlan)) {
            // F-08: un ex-Pro non deve ricevere avvisi o rimozioni immediate per inattività
            user.setLastActiveAt(now);
            user.setInactivityWarnedAt(null);
            user.setInactivityFilesPurgedAt(null);
        }
        userRepository.save(user);

        BillingDtos.PlanTransition transition =
                new BillingDtos.PlanTransition(userId, previousPlan, newPlan, previousTier, newTier, expiresAt);
        if (!previousPlan.equals(newPlan) || !previousTier.equals(newTier)) {
            log.info("Recomputed plan userId={} {}:{} -> {}:{}", userId, previousPlan, previousTier, newPlan, newTier);
        }
        return transition;
    }

    /** Ricalcola e invia le email transazionali di attivazione o rientro a Free dopo il commit. */
    @Transactional
    public BillingDtos.PlanTransition recomputeAndNotify(UUID userId) {
        BillingDtos.PlanTransition transition = recomputeUserPlan(userId);
        if (transition.upgraded()) {
            notifyProActivated(userId, BillingPlans.TIER_SESSION_PASS.equals(transition.newTier()));
        } else if (transition.downgraded()) {
            notifyBackToFree(userId);
        }
        return transition;
    }

    // =========================================================================
    // Grant manuali Admin (F-90)
    // =========================================================================

    @Transactional
    public BillingDtos.PlanTransition grantAdminPlan(UUID targetUserId, Instant expiresAt, String note) {
        UserEntity target = requireUser(targetUserId);
        Instant now = Instant.now(clock);
        if (expiresAt != null && !expiresAt.isAfter(now)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-plan-expiry",
                    "Scadenza non valida",
                    "La data di scadenza del grant deve essere futura."
            );
        }
        jdbcTemplate.update(
                "UPDATE billing_subscriptions SET status = 'canceled', canceled_at = ? "
                        + "WHERE user_id = ? AND provider = 'admin' AND status = 'active'",
                Timestamp.from(now),
                target.getId()
        );
        jdbcTemplate.update(
                """
                INSERT INTO billing_subscriptions (
                    id, user_id, provider, plan_tier, status, current_period_start, current_period_end,
                    last_event_occurred_at, note
                )
                VALUES (?, ?, 'admin', 'admin_comp', 'active', ?, ?, ?, ?)
                """,
                UUID.randomUUID(),
                target.getId(),
                Timestamp.from(now),
                expiresAt != null ? Timestamp.from(expiresAt) : null,
                Timestamp.from(now),
                truncate(note, 300)
        );
        return recomputeUserPlan(target.getId());
    }

    @Transactional
    public BillingDtos.PlanTransition revokeAdminPlan(UUID targetUserId) {
        UserEntity target = requireUser(targetUserId);
        jdbcTemplate.update(
                "UPDATE billing_subscriptions SET status = 'canceled', canceled_at = ? "
                        + "WHERE user_id = ? AND provider = 'admin' AND status = 'active'",
                Timestamp.from(Instant.now(clock)),
                target.getId()
        );
        return recomputeUserPlan(target.getId());
    }

    // =========================================================================
    // F-04: nessun addebito fantasma dopo l'eliminazione dell'account
    // =========================================================================

    /**
     * Blocca in ordine deterministico le righe {@code billing_subscriptions} dell'utente dentro la
     * transazione breve di cancellazione (prevenendo deadlock AB-BA con i webhook Paddle) e restituisce
     * gli abbonamenti ricorrenti ancora cancellabili da revocare post-commit sul provider esterno.
     */
    public List<SubscriptionRow> lockAndFindCancellableSubscriptions(UUID userId) {
        return jdbcTemplate.query(
                        "SELECT * FROM billing_subscriptions WHERE user_id = ? ORDER BY id ASC FOR UPDATE",
                        BillingEntitlementService::mapRow,
                        userId
                )
                .stream()
                .filter(row -> row.recurring() && CANCELLABLE_STATUSES.contains(row.status()))
                .toList();
    }

    /**
     * Revoca immediatamente sul Merchant of Record gli abbonamenti ricorrenti catturati prima del delete.
     * Da eseguire fuori da qualsiasi transazione DB per non trattenere lock o connessioni durante l'HTTP.
     */
    public void cancelCapturedSubscriptionsForAccountDeletion(List<SubscriptionRow> subscriptions) {
        if (subscriptions == null || subscriptions.isEmpty()) {
            return;
        }
        for (SubscriptionRow row : subscriptions) {
            if (!row.recurring() || !CANCELLABLE_STATUSES.contains(row.status())) {
                continue;
            }
            if (!row.provider().equals(billingProvider.providerId())) {
                alertAdmin("Abbonamento " + row.externalSubscriptionId() + " (provider " + row.provider()
                        + ") ancora attivo durante l'eliminazione GDPR di un account: chiudilo manualmente.");
                continue;
            }
            try {
                billingProvider.cancelSubscriptionImmediately(row.externalSubscriptionId());
                log.info("Canceled subscription immediately for account deletion provider={}", row.provider());
            } catch (RuntimeException ex) {
                log.warn("Subscription cancel failed during account deletion provider={} reason={}",
                        row.provider(), ex.getClass().getSimpleName());
                alertAdmin("Cancellazione immediata non riuscita per l'abbonamento " + row.externalSubscriptionId()
                        + " (provider " + row.provider() + ") durante l'eliminazione GDPR di un account: chiudilo manualmente.");
            }
        }
    }

    public void cancelActiveSubscriptionsForAccountDeletion(UUID userId) {
        cancelCapturedSubscriptionsForAccountDeletion(listSubscriptions(userId));
    }

    // =========================================================================
    // Scadenze: Pass Sessione, grant a termine e grace period past_due
    // =========================================================================

    @Scheduled(cron = "${ancora.billing.expire-cron:0 7 * * * *}")
    @Transactional
    public int expireElapsedEntitlements() {
        Instant now = Instant.now(clock);
        Timestamp nowTs = Timestamp.from(now);
        Set<UUID> affected = new LinkedHashSet<>(jdbcTemplate.queryForList(
                """
                UPDATE billing_subscriptions
                SET status = 'expired'
                WHERE status = 'active'
                  AND external_subscription_id IS NULL
                  AND current_period_end IS NOT NULL
                  AND current_period_end <= ?
                RETURNING user_id
                """,
                UUID.class,
                nowTs
        ));
        affected.addAll(jdbcTemplate.queryForList(
                "SELECT id FROM users WHERE plan = 'pro' AND plan_expires_at IS NOT NULL AND plan_expires_at <= ?",
                UUID.class,
                nowTs
        ));
        for (UUID userId : affected) {
            recomputeAndNotify(userId);
        }
        if (!affected.isEmpty()) {
            log.info("Expired elapsed entitlements usersRecomputed={}", affected.size());
        }
        return affected.size();
    }

    // =========================================================================
    // Export GDPR (F-05): solo metadati, zero dati carta
    // =========================================================================

    @Transactional(readOnly = true)
    public BillingDtos.BillingExportDto exportSummary(
            UUID userId,
            BillingDtos.ProAiBudgetDto currentCycle,
            BillingDtos.TrialAiBudgetDto trialAiBudget
    ) {
        UserEntity user = requireUser(userId);
        List<BillingDtos.BillingSubscriptionExportItem> items = listSubscriptions(userId).stream()
                .map(row -> new BillingDtos.BillingSubscriptionExportItem(
                        row.provider(),
                        row.planTier(),
                        row.status(),
                        row.cancelAtPeriodEnd(),
                        row.currentPeriodStart(),
                        row.currentPeriodEnd(),
                        row.canceledAt(),
                        row.createdAt()
                ))
                .toList();
        return new BillingDtos.BillingExportDto(
                effectivePlan(user),
                effectiveTier(user),
                isEffectivePro(user) ? user.getPlanExpiresAt() : null,
                items,
                currentCycle,
                trialAiBudget,
                "Nessun dato di carta è mai conservato da Ancora: pagamenti e fatture sono gestiti da Paddle.com (Merchant of Record)."
        );
    }

    // =========================================================================
    // Notifiche (inviate dopo il commit, errori mai propagati al flusso di fatturazione)
    // =========================================================================

    public void notifyProActivated(UUID userId, boolean sessionPass) {
        runAfterCommit(() -> userRepository.findById(userId).ifPresent(user -> {
            String expires = sessionPass && user.getPlanExpiresAt() != null
                    ? DATE_LABEL.format(user.getPlanExpiresAt())
                    : null;
            safeSend(() -> emailService.sendProActivatedEmail(user.getEmail(), user.getLocale(), sessionPass, expires),
                    "pro_activated");
        }));
    }

    public void notifyPastDue(UUID userId) {
        runAfterCommit(() -> userRepository.findById(userId).ifPresent(user ->
                safeSend(() -> emailService.sendPaymentPastDueEmail(user.getEmail(), user.getLocale()), "past_due")));
    }

    public void notifyBackToFree(UUID userId) {
        runAfterCommit(() -> userRepository.findById(userId).ifPresent(user ->
                safeSend(() -> emailService.sendBackToFreeEmail(user.getEmail(), user.getLocale()), "back_to_free")));
    }

    public void alertAdmin(String summary) {
        safeSend(() -> emailService.sendAdminBillingAlert(adminProperties.alertEmail(), summary), "admin_billing_alert");
    }

    public Instant pastDueGraceEnd(Instant pastDueSince) {
        return pastDueSince.plus(Duration.ofHours(Math.max(0L, properties.pastDueGraceHours())));
    }

    // =========================================================================
    // Helper interni
    // =========================================================================

    ActiveEntitlement evaluate(SubscriptionRow row, Instant now) {
        String status = row.status();
        if (BillingPlans.STATUS_ACTIVE.equals(status) || BillingPlans.STATUS_TRIALING.equals(status)) {
            if (row.recurring()) {
                if (row.cancelAtPeriodEnd() && row.currentPeriodEnd() != null) {
                    return row.currentPeriodEnd().isAfter(now) ? new ActiveEntitlement(row, row.currentPeriodEnd()) : null;
                }
                return new ActiveEntitlement(row, null);
            }
            if (row.currentPeriodEnd() == null) {
                return new ActiveEntitlement(row, null);
            }
            return row.currentPeriodEnd().isAfter(now) ? new ActiveEntitlement(row, row.currentPeriodEnd()) : null;
        }
        if (BillingPlans.STATUS_PAST_DUE.equals(status)) {
            Instant since = row.pastDueSince() != null
                    ? row.pastDueSince()
                    : (row.lastEventOccurredAt() != null ? row.lastEventOccurredAt() : now);
            Instant graceEnd = pastDueGraceEnd(since);
            return graceEnd.isAfter(now) ? new ActiveEntitlement(row, graceEnd) : null;
        }
        return null;
    }

    private UserEntity requireUser(UUID userId) {
        return userRepository.findById(userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "user-not-found",
                        "Utente non trovato",
                        "L'account indicato non esiste."
                ));
    }

    private static void runAfterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    private static void safeSend(Runnable send, String kind) {
        try {
            send.run();
        } catch (RuntimeException ex) {
            log.warn("Billing email delivery failed kind={} reason={}", kind, ex.getClass().getSimpleName());
        }
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max);
    }

    static SubscriptionRow mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new SubscriptionRow(
                rs.getObject("id", UUID.class),
                rs.getObject("user_id", UUID.class),
                rs.getString("provider"),
                rs.getString("external_customer_id"),
                rs.getString("external_subscription_id"),
                rs.getString("external_transaction_id"),
                rs.getString("price_id"),
                rs.getString("plan_tier"),
                rs.getString("status"),
                rs.getBoolean("cancel_at_period_end"),
                toInstant(rs.getObject("current_period_start", OffsetDateTime.class)),
                toInstant(rs.getObject("current_period_end", OffsetDateTime.class)),
                toInstant(rs.getObject("past_due_since", OffsetDateTime.class)),
                toInstant(rs.getObject("canceled_at", OffsetDateTime.class)),
                toInstant(rs.getObject("last_event_occurred_at", OffsetDateTime.class)),
                toInstant(rs.getObject("created_at", OffsetDateTime.class))
        );
    }

    private static Instant toInstant(OffsetDateTime value) {
        return value == null ? null : value.toInstant();
    }
}
