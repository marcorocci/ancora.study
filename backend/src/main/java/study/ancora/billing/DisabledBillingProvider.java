package study.ancora.billing;

import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import study.ancora.account.UserEntity;
import study.ancora.common.error.ApiProblemException;

/**
 * Provider attivo prima dell'attivazione commerciale: il checkout è spento, ma il motore entitlement,
 * il Portafoglio AI Pro e i grant manuali Admin restano pienamente funzionanti (docs/pro.md §4.2.3).
 */
public class DisabledBillingProvider implements BillingProvider {

    private static final Logger log = LoggerFactory.getLogger(DisabledBillingProvider.class);

    @Override
    public String providerId() {
        return BillingProperties.PROVIDER_DISABLED;
    }

    @Override
    public boolean checkoutEnabled() {
        return false;
    }

    @Override
    public CheckoutTransaction createCheckoutTransaction(UserEntity user, String planTier, String priceId) {
        throw disabled();
    }

    @Override
    public String createPortalSession(String customerId, List<String> subscriptionIds) {
        throw disabled();
    }

    @Override
    public void cancelSubscriptionImmediately(String subscriptionId) {
        log.warn("Billing provider disabled: subscription cancellation requires manual closure");
        throw new IllegalStateException("Billing provider disabled");
    }

    @Override
    public void verifyWebhookSignature(String signatureHeader, byte[] rawBody, Instant now) {
        throw new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "not-found",
                "Risorsa non trovata",
                "La risorsa richiesta non esiste."
        );
    }

    static ApiProblemException disabled() {
        return new ApiProblemException(
                HttpStatus.CONFLICT,
                "billing-disabled",
                "Pagamenti non ancora attivi",
                "Gli acquisti del Piano Pro non sono ancora disponibili. Riprova più avanti."
        );
    }
}
