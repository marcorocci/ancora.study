package study.ancora.billing;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import study.ancora.account.UserEntity;

/**
 * Provider simulato per sviluppo locale ed E2E senza carte reali (docs/pro.md §4.2.3).
 * Genera transazioni {@code txn_mock_...} e firma webhook sintetici con lo stesso schema HMAC-SHA256
 * di Paddle, così la verifica e la macchina a stati percorrono esattamente lo stesso codice.
 * Non può essere attivato con APP_ENV=production (controllo all'avvio in BillingConfig).
 */
public class MockBillingProvider implements BillingProvider {

    static final String DEFAULT_MOCK_SECRET = "mock-local-webhook-secret-not-for-production";
    private static final Logger log = LoggerFactory.getLogger(MockBillingProvider.class);

    private final BillingProperties properties;
    private final String publicUrl;

    public MockBillingProvider(BillingProperties properties, String publicUrl) {
        this.properties = properties;
        this.publicUrl = publicUrl != null && publicUrl.endsWith("/")
                ? publicUrl.substring(0, publicUrl.length() - 1)
                : publicUrl;
    }

    @Override
    public String providerId() {
        return BillingProperties.PROVIDER_MOCK;
    }

    @Override
    public boolean checkoutEnabled() {
        return true;
    }

    @Override
    public CheckoutTransaction createCheckoutTransaction(UserEntity user, String planTier, String priceId) {
        String txnId = "txn_mock_" + UUID.randomUUID().toString().replace("-", "");
        String url = publicUrl + "/billing/checkout?mockTxn=" + URLEncoder.encode(txnId, StandardCharsets.UTF_8)
                + "&plan=" + URLEncoder.encode(planTier, StandardCharsets.UTF_8);
        return new CheckoutTransaction(txnId, url, "mock");
    }

    @Override
    public String createPortalSession(String customerId, List<String> subscriptionIds) {
        return publicUrl + "/profile?billing=mock-portal";
    }

    @Override
    public void cancelSubscriptionImmediately(String subscriptionId) {
        log.info("Mock billing: subscription canceled immediately (simulated)");
    }

    @Override
    public void verifyWebhookSignature(String signatureHeader, byte[] rawBody, Instant now) {
        PaddleSignatureVerifier.verify(
                signatureHeader,
                rawBody,
                webhookSecret(),
                now,
                properties.paddleWebhookMaxAgeSeconds()
        );
    }

    public String signSyntheticEvent(byte[] rawBody, Instant now) {
        return PaddleSignatureVerifier.buildHeader(now.getEpochSecond(), rawBody, webhookSecret());
    }

    private String webhookSecret() {
        String configured = properties.paddleWebhookSecret();
        return configured != null && !configured.isBlank() ? configured.trim() : DEFAULT_MOCK_SECRET;
    }
}
