package study.ancora.billing;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.error.ApiProblemException;

/**
 * Ricezione webhook Paddle Billing v2 (e sintetici mock) sicura, idempotente e ordinata (docs/pro.md §1.5, §4.2.5):
 * verifica HMAC-SHA256 sui byte grezzi, deduplicazione su billing_webhook_events(provider, event_id),
 * scarto degli eventi più vecchi dell'ultimo applicato e ricalcolo del piano dalla sorgente di verità.
 * L'inserimento di deduplicazione e l'elaborazione condividono la stessa transazione: se l'elaborazione
 * fallisce la riga non resta registrata e il retry automatico di Paddle viene rielaborato correttamente.
 */
@Service
public class BillingWebhookService {

    private static final Logger log = LoggerFactory.getLogger(BillingWebhookService.class);

    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final BillingProvider billingProvider;
    private final BillingProperties properties;
    private final BillingEntitlementService entitlementService;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public BillingWebhookService(
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            BillingProvider billingProvider,
            BillingProperties properties,
            BillingEntitlementService entitlementService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.billingProvider = billingProvider;
        this.properties = properties;
        this.entitlementService = entitlementService;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    public record WebhookResult(String eventId, String state, boolean duplicate) {
    }

    private record Outcome(String state, UUID userId, String summary) {
        static Outcome ignored(UUID userId, String summary) {
            return new Outcome("ignored", userId, summary);
        }

        static Outcome processed(UUID userId, String summary) {
            return new Outcome("processed", userId, summary);
        }
    }

    @Transactional
    public WebhookResult handle(String signatureHeader, byte[] rawBody) {
        Instant now = Instant.now(clock);
        billingProvider.verifyWebhookSignature(signatureHeader, rawBody, now);

        JsonNode root;
        try {
            root = objectMapper.readTree(rawBody);
        } catch (IOException ex) {
            throw badPayload();
        }
        String eventId = root.path("event_id").asText("").trim();
        String eventType = root.path("event_type").asText("").trim().toLowerCase(Locale.ROOT);
        Instant occurredAt = parseInstant(root.path("occurred_at"));
        if (eventId.isEmpty() || eventType.isEmpty() || occurredAt == null || eventId.length() > 128) {
            throw badPayload();
        }

        String providerId = billingProvider.providerId();
        int inserted = jdbcTemplate.update(
                """
                INSERT INTO billing_webhook_events (provider, event_id, event_type, occurred_at, processing_state, received_at)
                VALUES (?, ?, ?, ?, 'processed', ?)
                ON CONFLICT (provider, event_id) DO NOTHING
                """,
                providerId,
                eventId,
                truncate(eventType, 64),
                Timestamp.from(occurredAt),
                Timestamp.from(now)
        );
        if (inserted == 0) {
            log.info("Duplicate billing webhook ignored provider={} eventType={}", providerId, eventType);
            return new WebhookResult(eventId, "duplicate", true);
        }

        JsonNode data = root.path("data");
        Outcome outcome = switch (eventType) {
            case "subscription.created", "subscription.activated", "subscription.updated",
                 "subscription.resumed", "subscription.trialing", "subscription.past_due",
                 "subscription.canceled", "subscription.paused" -> handleSubscription(eventType, data, occurredAt);
            case "transaction.completed" -> handleTransactionCompleted(data, occurredAt);
            case "adjustment.created", "adjustment.updated" -> handleAdjustment(data, occurredAt);
            default -> Outcome.ignored(null, "Evento non gestito");
        };

        jdbcTemplate.update(
                "UPDATE billing_webhook_events SET processing_state = ?, user_id = ?, summary = ? WHERE provider = ? AND event_id = ?",
                outcome.state(),
                outcome.userId(),
                truncate(outcome.summary(), 500),
                providerId,
                eventId
        );
        log.info("Billing webhook handled provider={} eventType={} state={}", providerId, eventType, outcome.state());
        return new WebhookResult(eventId, outcome.state(), false);
    }

    // =========================================================================
    // Abbonamenti ricorrenti (Pro Mensile / Pro Annuale)
    // =========================================================================

    private Outcome handleSubscription(String eventType, JsonNode data, Instant occurredAt) {
        String providerId = billingProvider.providerId();
        String subscriptionId = text(data, "id");
        if (subscriptionId == null) {
            return Outcome.ignored(null, "Abbonamento senza id");
        }
        String customerId = text(data, "customer_id");
        Optional<BillingEntitlementService.SubscriptionRow> existing = findBySubscriptionId(subscriptionId);
        UUID userId = resolveUserId(data.path("custom_data"), existing.map(BillingEntitlementService.SubscriptionRow::userId).orElse(null), customerId);
        if (userId == null) {
            return Outcome.ignored(null, "Utente non risolvibile per l'abbonamento");
        }
        if (existing.isPresent()
                && existing.get().lastEventOccurredAt() != null
                && occurredAt.isBefore(existing.get().lastEventOccurredAt())) {
            return Outcome.ignored(userId, "Evento fuori ordine più vecchio dello stato applicato");
        }

        String priceId = firstPriceId(data.path("items"));
        String tier = Optional.ofNullable(properties.tierForPriceId(priceId))
                .or(() -> Optional.ofNullable(text(data.path("custom_data"), "plan_tier")))
                .or(() -> existing.map(BillingEntitlementService.SubscriptionRow::planTier))
                .orElse(null);
        if (!BillingPlans.TIER_PRO_MONTHLY.equals(tier) && !BillingPlans.TIER_PRO_ANNUAL.equals(tier)) {
            return Outcome.ignored(userId, "Prezzo dell'abbonamento non riconosciuto");
        }

        String status = mapSubscriptionStatus(text(data, "status"), eventType);
        JsonNode period = data.path("current_billing_period");
        Instant periodStart = firstNonNull(
                parseInstant(period.path("starts_at")),
                parseInstant(data.path("started_at")),
                existing.map(BillingEntitlementService.SubscriptionRow::currentPeriodStart).orElse(null),
                occurredAt
        );
        Instant periodEnd = parseInstant(period.path("ends_at"));
        boolean cancelAtPeriodEnd = "cancel".equalsIgnoreCase(data.path("scheduled_change").path("action").asText(""));
        Instant canceledAt = parseInstant(data.path("canceled_at"));
        String previousStatus = existing.map(BillingEntitlementService.SubscriptionRow::status).orElse(null);
        Instant pastDueSince = BillingPlans.STATUS_PAST_DUE.equals(status)
                ? existing.map(BillingEntitlementService.SubscriptionRow::pastDueSince).filter(v -> v != null).orElse(occurredAt)
                : null;

        if (existing.isPresent()) {
            jdbcTemplate.update(
                    """
                    UPDATE billing_subscriptions
                    SET external_customer_id = COALESCE(?, external_customer_id),
                        price_id = COALESCE(?, price_id),
                        plan_tier = ?,
                        status = ?,
                        cancel_at_period_end = ?,
                        current_period_start = ?,
                        current_period_end = ?,
                        past_due_since = ?,
                        canceled_at = ?,
                        last_event_occurred_at = ?
                    WHERE id = ?
                    """,
                    customerId,
                    priceId,
                    tier,
                    status,
                    cancelAtPeriodEnd,
                    Timestamp.from(periodStart),
                    toTs(periodEnd),
                    toTs(pastDueSince),
                    toTs(canceledAt),
                    Timestamp.from(occurredAt),
                    existing.get().id()
            );
        } else {
            jdbcTemplate.update(
                    """
                    INSERT INTO billing_subscriptions (
                        id, user_id, provider, external_customer_id, external_subscription_id, price_id,
                        plan_tier, status, cancel_at_period_end, current_period_start, current_period_end,
                        past_due_since, canceled_at, last_event_occurred_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    UUID.randomUUID(),
                    userId,
                    providerId,
                    customerId,
                    subscriptionId,
                    priceId,
                    tier,
                    status,
                    cancelAtPeriodEnd,
                    Timestamp.from(periodStart),
                    toTs(periodEnd),
                    toTs(pastDueSince),
                    toTs(canceledAt),
                    Timestamp.from(occurredAt)
            );
        }

        rememberCustomerId(userId, customerId);
        BillingDtos.PlanTransition transition = entitlementService.recomputeAndNotify(userId);
        if (BillingPlans.STATUS_PAST_DUE.equals(status) && !BillingPlans.STATUS_PAST_DUE.equals(previousStatus)) {
            entitlementService.notifyPastDue(userId);
        }
        return Outcome.processed(userId, "Abbonamento " + tier + " → " + status + " (piano " + transition.newPlan() + ")");
    }

    // =========================================================================
    // Pass Sessione d'Esame 90 giorni (transazione una tantum, nessun rinnovo)
    // =========================================================================

    private Outcome handleTransactionCompleted(JsonNode data, Instant occurredAt) {
        String transactionId = text(data, "id");
        String customerId = text(data, "customer_id");
        if (transactionId == null) {
            return Outcome.ignored(null, "Transazione senza id");
        }
        if (text(data, "subscription_id") != null) {
            UUID userId = resolveUserId(data.path("custom_data"), null, customerId);
            if (userId != null) {
                rememberCustomerId(userId, customerId);
            }
            return Outcome.ignored(userId, "Transazione di un abbonamento: gestita dagli eventi subscription.*");
        }

        String priceId = firstPriceId(data.path("items"));
        String tier = Optional.ofNullable(properties.tierForPriceId(priceId))
                .orElseGet(() -> text(data.path("custom_data"), "plan_tier"));
        UUID userId = resolveUserId(data.path("custom_data"), null, customerId);
        if (!BillingPlans.TIER_SESSION_PASS.equals(tier)) {
            return Outcome.ignored(userId, "Transazione una tantum non riconosciuta come Pass Sessione");
        }
        if (userId == null) {
            return Outcome.ignored(null, "Utente non risolvibile per il Pass Sessione");
        }
        String providerId = billingProvider.providerId();
        Integer already = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM billing_subscriptions WHERE provider = ? AND external_transaction_id = ?",
                Integer.class,
                providerId,
                transactionId
        );
        if (already != null && already > 0) {
            return Outcome.ignored(userId, "Pass Sessione già registrato per questa transazione");
        }

        Instant existingEnd = entitlementService.activeEntitlements(userId).stream()
                .filter(ent -> BillingPlans.TIER_SESSION_PASS.equals(ent.row().planTier()))
                .map(ent -> ent.row().currentPeriodEnd())
                .filter(end -> end != null)
                .max(Instant::compareTo)
                .orElse(null);
        Instant start = existingEnd != null && existingEnd.isAfter(occurredAt) ? existingEnd : occurredAt;
        Instant end = start.plus(Duration.ofDays(properties.sessionPassDays()));

        jdbcTemplate.update(
                """
                INSERT INTO billing_subscriptions (
                    id, user_id, provider, external_customer_id, external_transaction_id, price_id,
                    plan_tier, status, cancel_at_period_end, current_period_start, current_period_end,
                    last_event_occurred_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 'session_pass_90d', 'active', FALSE, ?, ?, ?)
                """,
                UUID.randomUUID(),
                userId,
                providerId,
                customerId,
                transactionId,
                priceId,
                Timestamp.from(start),
                Timestamp.from(end),
                Timestamp.from(occurredAt)
        );
        rememberCustomerId(userId, customerId);
        BillingDtos.PlanTransition transition = entitlementService.recomputeUserPlan(userId);
        entitlementService.notifyProActivated(userId, true);
        return Outcome.processed(userId, "Pass Sessione attivo fino a " + end + " (piano " + transition.newPlan() + ")");
    }

    // =========================================================================
    // Rimborsi e chargeback approvati: revoca del Pass Sessione associato
    // =========================================================================

    private Outcome handleAdjustment(JsonNode data, Instant occurredAt) {
        String action = data.path("action").asText("").toLowerCase(Locale.ROOT);
        String status = data.path("status").asText("").toLowerCase(Locale.ROOT);
        String transactionId = text(data, "transaction_id");
        if (!("refund".equals(action) || "chargeback".equals(action)) || !"approved".equals(status) || transactionId == null) {
            return Outcome.ignored(null, "Rettifica non rilevante (azione " + action + ", stato " + status + ")");
        }
        List<UUID> affected = jdbcTemplate.queryForList(
                """
                UPDATE billing_subscriptions
                SET status = 'refunded', canceled_at = ?, last_event_occurred_at = ?
                WHERE provider = ? AND external_transaction_id = ? AND plan_tier = 'session_pass_90d'
                  AND status <> 'refunded'
                RETURNING user_id
                """,
                UUID.class,
                Timestamp.from(Instant.now(clock)),
                Timestamp.from(occurredAt),
                billingProvider.providerId(),
                transactionId
        );
        if (affected.isEmpty()) {
            return Outcome.ignored(null, "Nessun Pass Sessione associato alla transazione rimborsata");
        }
        UUID userId = affected.getFirst();
        entitlementService.recomputeAndNotify(userId);
        return Outcome.processed(userId, "Pass Sessione revocato per " + action);
    }

    // =========================================================================
    // Helper
    // =========================================================================

    private UUID resolveUserId(JsonNode customData, UUID fromExistingRow, String customerId) {
        String rawUserId = text(customData, "user_id");
        if (rawUserId != null) {
            try {
                UUID candidate = UUID.fromString(rawUserId);
                if (userRepository.existsById(candidate)) {
                    return candidate;
                }
            } catch (IllegalArgumentException ignored) {
                // custom_data non valido: si prosegue con le altre strategie
            }
        }
        if (fromExistingRow != null) {
            return fromExistingRow;
        }
        if (customerId != null) {
            return userRepository.findByBillingCustomerId(customerId).map(UserEntity::getId).orElse(null);
        }
        return null;
    }

    private void rememberCustomerId(UUID userId, String customerId) {
        if (customerId == null || customerId.length() > 128) {
            return;
        }
        userRepository.findById(userId).ifPresent(user -> {
            if (user.getBillingCustomerId() == null && !userRepository.existsByBillingCustomerId(customerId)) {
                user.setBillingCustomerId(customerId);
                userRepository.save(user);
            }
        });
    }

    private Optional<BillingEntitlementService.SubscriptionRow> findBySubscriptionId(String subscriptionId) {
        List<BillingEntitlementService.SubscriptionRow> rows = jdbcTemplate.query(
                "SELECT * FROM billing_subscriptions WHERE provider = ? AND external_subscription_id = ? FOR UPDATE",
                BillingEntitlementService::mapRow,
                billingProvider.providerId(),
                subscriptionId
        );
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    private static String mapSubscriptionStatus(String raw, String eventType) {
        String norm = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
        return switch (norm) {
            case "active", "trialing", "past_due", "paused", "canceled" -> norm;
            default -> switch (eventType) {
                case "subscription.canceled" -> BillingPlans.STATUS_CANCELED;
                case "subscription.paused" -> BillingPlans.STATUS_PAUSED;
                case "subscription.past_due" -> BillingPlans.STATUS_PAST_DUE;
                case "subscription.trialing" -> BillingPlans.STATUS_TRIALING;
                default -> BillingPlans.STATUS_ACTIVE;
            };
        };
    }

    private static String firstPriceId(JsonNode items) {
        if (items == null || !items.isArray()) {
            return null;
        }
        for (JsonNode item : items) {
            String direct = text(item, "price_id");
            if (direct != null) {
                return direct;
            }
            String nested = text(item.path("price"), "id");
            if (nested != null) {
                return nested;
            }
        }
        return null;
    }

    private static String text(JsonNode node, String field) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return null;
        }
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        String text = value.asText("").trim();
        return text.isEmpty() ? null : text;
    }

    private static Instant parseInstant(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return null;
        }
        String raw = node.asText("").trim();
        if (raw.isEmpty()) {
            return null;
        }
        try {
            return Instant.parse(raw);
        } catch (DateTimeParseException ex) {
            try {
                return java.time.OffsetDateTime.parse(raw).toInstant();
            } catch (DateTimeParseException ignored) {
                return null;
            }
        }
    }

    @SafeVarargs
    private static <T> T firstNonNull(T... values) {
        for (T v : values) {
            if (v != null) {
                return v;
            }
        }
        return null;
    }

    private static Timestamp toTs(Instant value) {
        return value == null ? null : Timestamp.from(value);
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return null;
        }
        return value.length() <= max ? value : value.substring(0, max);
    }

    private static ApiProblemException badPayload() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-webhook-payload",
                "Webhook non valido",
                "Il corpo del webhook non contiene event_id, event_type e occurred_at validi."
        );
    }
}
