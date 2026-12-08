package study.ancora.billing;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.error.ApiProblemException;

/**
 * Orchestrazione REST del Piano Pro (docs/pro.md §4.2.7): stato completo, checkout Paddle o simulato,
 * Customer Portal e completamento del checkout mock tramite webhook sintetici firmati che percorrono
 * lo stesso identico codice di verifica e macchina a stati dei webhook Paddle reali.
 */
@Service
public class BillingService {

    private static final Logger log = LoggerFactory.getLogger(BillingService.class);

    private final UserRepository userRepository;
    private final BillingProperties properties;
    private final BillingProvider billingProvider;
    private final BillingEntitlementService entitlementService;
    private final ProAiBudgetService budgetService;
    private final TrialAiBudgetService trialBudgetService;
    private final BillingWebhookService webhookService;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public BillingService(
            UserRepository userRepository,
            BillingProperties properties,
            BillingProvider billingProvider,
            BillingEntitlementService entitlementService,
            ProAiBudgetService budgetService,
            TrialAiBudgetService trialBudgetService,
            BillingWebhookService webhookService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.userRepository = userRepository;
        this.properties = properties;
        this.billingProvider = billingProvider;
        this.entitlementService = entitlementService;
        this.budgetService = budgetService;
        this.trialBudgetService = trialBudgetService;
        this.webhookService = webhookService;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public BillingDtos.BillingStatusResponse getStatus(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        boolean pro = entitlementService.isEffectivePro(user);
        Optional<BillingEntitlementService.ActiveEntitlement> primary =
                pro ? entitlementService.primaryEntitlement(userId) : Optional.empty();
        BillingEntitlementService.SubscriptionRow row = primary.map(BillingEntitlementService.ActiveEntitlement::row).orElse(null);
        boolean recurring = row != null && row.recurring();
        boolean paddle = BillingProperties.PROVIDER_PADDLE.equals(billingProvider.providerId());
        boolean canOpenPortal = billingProvider.checkoutEnabled()
                && (paddle ? user.getBillingCustomerId() != null : hasRecurringSubscription(userId));

        return new BillingDtos.BillingStatusResponse(
                pro,
                entitlementService.effectivePlan(user),
                entitlementService.effectiveTier(user),
                pro ? user.getPlanExpiresAt() : null,
                row != null ? row.status() : null,
                row != null && row.cancelAtPeriodEnd(),
                row != null ? row.currentPeriodStart() : null,
                row != null ? row.currentPeriodEnd() : null,
                recurring && !row.cancelAtPeriodEnd(),
                billingProvider.providerId(),
                billingProvider.checkoutEnabled(),
                paddle ? (properties.isLivePaddle() ? "production" : "sandbox") : null,
                paddle ? BillingProperties.blankToNull(properties.paddleClientToken()) : null,
                canOpenPortal,
                planOffers(),
                budgetService.getSnapshot(userId),
                entitlementService.docsQuotaBytes(user),
                entitlementService.videoQuotaBytes(user),
                trialBudgetService.getSnapshot(user)
        );
    }

    @Transactional
    public BillingDtos.CheckoutSessionResponse createCheckout(UUID userId, BillingDtos.CreateCheckoutRequest request) {
        UserEntity user = requireActiveUser(userId);
        String tier = request.planTier() == null ? "" : request.planTier().trim().toLowerCase(Locale.ROOT);
        if (!BillingPlans.PURCHASABLE_TIERS.contains(tier)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-plan-tier",
                    "Piano non valido",
                    "Scegli Pro Mensile, Pro Annuale oppure Pass Sessione 90 giorni."
            );
        }
        if (!billingProvider.checkoutEnabled()) {
            throw DisabledBillingProvider.disabled();
        }
        if (!BillingPlans.TIER_SESSION_PASS.equals(tier) && hasRecurringSubscription(userId)) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "subscription-already-active",
                    "Abbonamento già attivo",
                    "Hai già un abbonamento Pro attivo: gestiscilo o cambialo dal portale cliente."
            );
        }
        String priceId = properties.priceIdForTier(tier);
        boolean paddle = BillingProperties.PROVIDER_PADDLE.equals(billingProvider.providerId());
        if (paddle && priceId == null) {
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "billing-price-not-configured",
                    "Prezzo non configurato",
                    "Questo piano non è ancora acquistabile. Riprova più avanti."
            );
        }

        BillingProvider.CheckoutTransaction txn = billingProvider.createCheckoutTransaction(user, tier, priceId);
        log.info("Created checkout transaction provider={} tier={}", billingProvider.providerId(), tier);
        return new BillingDtos.CheckoutSessionResponse(
                billingProvider.providerId(),
                txn.mode(),
                txn.transactionId(),
                txn.checkoutUrl(),
                paddle ? (properties.isLivePaddle() ? "production" : "sandbox") : null,
                paddle ? BillingProperties.blankToNull(properties.paddleClientToken()) : null,
                tier
        );
    }

    @Transactional(readOnly = true)
    public BillingDtos.PortalSessionResponse createPortalSession(UUID userId) {
        UserEntity user = requireActiveUser(userId);
        if (!billingProvider.checkoutEnabled()) {
            throw DisabledBillingProvider.disabled();
        }
        List<String> subscriptionIds = entitlementService.listSubscriptions(userId).stream()
                .filter(BillingEntitlementService.SubscriptionRow::recurring)
                .filter(row -> row.provider().equals(billingProvider.providerId()))
                .filter(row -> !BillingPlans.STATUS_CANCELED.equals(row.status()))
                .map(BillingEntitlementService.SubscriptionRow::externalSubscriptionId)
                .toList();
        String customerId = user.getBillingCustomerId();
        if (BillingProperties.PROVIDER_PADDLE.equals(billingProvider.providerId()) && customerId == null) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "billing-customer-missing",
                    "Nessun cliente di fatturazione",
                    "Non risulta ancora alcun acquisto collegato al tuo account."
            );
        }
        return new BillingDtos.PortalSessionResponse(billingProvider.createPortalSession(customerId, subscriptionIds));
    }

    /**
     * Completamento del checkout simulato (solo provider mock): costruisce eventi in formato Paddle v2,
     * li firma HMAC-SHA256 e li consegna al servizio webhook reale.
     */
    public BillingDtos.BillingStatusResponse completeMockCheckout(UUID userId, BillingDtos.MockCompleteCheckoutRequest request) {
        if (!(billingProvider instanceof MockBillingProvider mock)) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "not-found",
                    "Risorsa non trovata",
                    "La risorsa richiesta non esiste."
            );
        }
        requireActiveUser(userId);
        String tier = request.planTier().trim().toLowerCase(Locale.ROOT);
        String outcome = request.outcome().trim().toLowerCase(Locale.ROOT);
        String txnId = request.transactionId().trim();
        if (!BillingPlans.PURCHASABLE_TIERS.contains(tier) || !txnId.startsWith("txn_mock_")) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-mock-checkout",
                    "Checkout simulato non valido",
                    "Transazione o piano del checkout simulato non validi."
            );
        }
        if (!"paid".equals(outcome)) {
            return getStatus(userId);
        }

        Instant now = Instant.now(clock);
        String customerId = "ctm_mock_" + userId.toString().replace("-", "").substring(0, 20);
        ObjectNode customData = objectMapper.createObjectNode()
                .put("user_id", userId.toString())
                .put("plan_tier", tier);

        if (BillingPlans.TIER_SESSION_PASS.equals(tier)) {
            ObjectNode data = objectMapper.createObjectNode();
            data.put("id", txnId);
            data.put("status", "completed");
            data.put("customer_id", customerId);
            data.putNull("subscription_id");
            data.set("custom_data", customData);
            data.putArray("items").addObject().put("price_id", "pri_mock_session_pass_90d").put("quantity", 1);
            deliverSynthetic(mock, "transaction.completed", data, now);
        } else {
            Duration period = BillingPlans.TIER_PRO_ANNUAL.equals(tier) ? Duration.ofDays(365) : Duration.ofDays(30);
            ObjectNode data = objectMapper.createObjectNode();
            data.put("id", "sub_mock_" + txnId.substring("txn_mock_".length()));
            data.put("status", "active");
            data.put("customer_id", customerId);
            data.set("custom_data", customData);
            data.putArray("items").addObject().putObject("price").put("id", "pri_mock_" + tier);
            ObjectNode billing = data.putObject("current_billing_period");
            billing.put("starts_at", now.toString());
            billing.put("ends_at", now.plus(period).toString());
            data.putNull("scheduled_change");
            deliverSynthetic(mock, "subscription.created", data, now);
        }
        return getStatus(userId);
    }

    public BillingDtos.PublicBillingConfigResponse publicConfig() {
        boolean paddle = BillingProperties.PROVIDER_PADDLE.equals(billingProvider.providerId());
        return new BillingDtos.PublicBillingConfigResponse(
                billingProvider.providerId(),
                billingProvider.checkoutEnabled(),
                paddle ? (properties.isLivePaddle() ? "production" : "sandbox") : null,
                paddle ? BillingProperties.blankToNull(properties.paddleClientToken()) : null
        );
    }

    public List<BillingDtos.PlanOfferDto> planOffers() {
        boolean enabled = billingProvider.checkoutEnabled();
        boolean paddle = BillingProperties.PROVIDER_PADDLE.equals(billingProvider.providerId());
        return List.of(
                new BillingDtos.PlanOfferDto(
                        BillingPlans.TIER_PRO_MONTHLY,
                        properties.proMonthlyDisplayPriceEur(),
                        "month",
                        true,
                        0,
                        enabled && (!paddle || properties.priceIdForTier(BillingPlans.TIER_PRO_MONTHLY) != null)
                ),
                new BillingDtos.PlanOfferDto(
                        BillingPlans.TIER_PRO_ANNUAL,
                        properties.proAnnualDisplayPriceEur(),
                        "year",
                        true,
                        0,
                        enabled && (!paddle || properties.priceIdForTier(BillingPlans.TIER_PRO_ANNUAL) != null)
                ),
                new BillingDtos.PlanOfferDto(
                        BillingPlans.TIER_SESSION_PASS,
                        properties.sessionPassDisplayPriceEur(),
                        "once",
                        false,
                        properties.sessionPassDays(),
                        enabled && (!paddle || properties.priceIdForTier(BillingPlans.TIER_SESSION_PASS) != null)
                )
        );
    }

    private void deliverSynthetic(MockBillingProvider mock, String eventType, ObjectNode data, Instant now) {
        ObjectNode event = objectMapper.createObjectNode();
        event.put("event_id", "evt_mock_" + UUID.randomUUID().toString().replace("-", ""));
        event.put("event_type", eventType);
        event.put("occurred_at", now.toString());
        event.put("notification_id", "ntf_mock_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16));
        event.set("data", data);
        byte[] raw;
        try {
            raw = objectMapper.writeValueAsString(event).getBytes(StandardCharsets.UTF_8);
        } catch (Exception ex) {
            throw new IllegalStateException("Serializzazione evento mock fallita", ex);
        }
        webhookService.handle(mock.signSyntheticEvent(raw, now), raw);
    }

    private boolean hasRecurringSubscription(UUID userId) {
        return entitlementService.activeEntitlements(userId).stream()
                .anyMatch(ent -> ent.row().recurring() && !ent.row().cancelAtPeriodEnd());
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
}
