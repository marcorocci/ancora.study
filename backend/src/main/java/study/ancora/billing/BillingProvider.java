package study.ancora.billing;

import java.time.Instant;
import java.util.List;
import study.ancora.account.UserEntity;

/**
 * Astrazione del Merchant of Record (docs/pro.md §4.2.3): Paddle Billing v2 in produzione,
 * mock locale per sviluppo/E2E (bloccato in produzione), disabled prima dell'attivazione commerciale.
 */
public interface BillingProvider {

    /** Valore salvato in billing_subscriptions.provider e billing_webhook_events.provider. */
    String providerId();

    boolean checkoutEnabled();

    CheckoutTransaction createCheckoutTransaction(UserEntity user, String planTier, String priceId);

    String createPortalSession(String customerId, List<String> subscriptionIds);

    void cancelSubscriptionImmediately(String subscriptionId);

    void verifyWebhookSignature(String signatureHeader, byte[] rawBody, Instant now);

    /** mode: paddle_overlay | redirect | mock */
    record CheckoutTransaction(String transactionId, String checkoutUrl, String mode) {
    }
}
