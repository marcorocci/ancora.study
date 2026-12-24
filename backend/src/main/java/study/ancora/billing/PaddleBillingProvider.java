package study.ancora.billing;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import study.ancora.account.UserEntity;
import study.ancora.common.error.ApiProblemException;

/**
 * Client Paddle Billing API v2 (sandbox/live): transazioni di checkout, sessioni del Customer Portal,
 * cancellazione immediata per F-04 e verifica HMAC-SHA256 dei webhook sui byte grezzi.
 * La chiave API viaggia solo nell'header Authorization e non viene mai loggata (NF-04).
 */
public class PaddleBillingProvider implements BillingProvider {

    private static final Logger log = LoggerFactory.getLogger(PaddleBillingProvider.class);
    private static final Duration HTTP_TIMEOUT = Duration.ofSeconds(15);

    private final BillingProperties properties;
    private final String publicUrl;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public PaddleBillingProvider(BillingProperties properties, String publicUrl, ObjectMapper objectMapper) {
        this.properties = properties;
        this.publicUrl = trimTrailingSlash(publicUrl);
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(HTTP_TIMEOUT).build();
    }

    @Override
    public String providerId() {
        return BillingProperties.PROVIDER_PADDLE;
    }

    @Override
    public boolean checkoutEnabled() {
        return hasText(properties.paddleApiKey()) && hasText(properties.paddleClientToken());
    }

    @Override
    public CheckoutTransaction createCheckoutTransaction(UserEntity user, String planTier, String priceId) {
        ObjectNode body = objectMapper.createObjectNode();
        ArrayNode items = body.putArray("items");
        ObjectNode item = items.addObject();
        item.put("price_id", priceId);
        item.put("quantity", 1);
        if (hasText(user.getBillingCustomerId())) {
            body.put("customer_id", user.getBillingCustomerId());
        }
        ObjectNode customData = body.putObject("custom_data");
        customData.put("user_id", user.getId().toString());
        customData.put("plan_tier", planTier);
        // Paddle Billing v2 rifiuta checkout.url non HTTPS (es. http://127.0.0.1 in locale):
        // se l'URL pubblico non è HTTPS lo omettiamo così Paddle usa il Default Payment Link configurato.
        if (isHttpsUrl(publicUrl)) {
            body.putObject("checkout").put("url", publicUrl + "/billing/checkout");
        }

        JsonNode root = send("POST", "/transactions", body);
        JsonNode data = root.path("data");
        String transactionId = data.path("id").asText("");
        if (transactionId.isBlank()) {
            throw providerError();
        }
        String checkoutUrl = data.path("checkout").path("url").asText("");
        if (checkoutUrl.isBlank()) {
            checkoutUrl = publicUrl + "/billing/checkout?_ptxn=" + URLEncoder.encode(transactionId, StandardCharsets.UTF_8);
        }
        return new CheckoutTransaction(transactionId, checkoutUrl, "paddle_overlay");
    }

    @Override
    public String createPortalSession(String customerId, List<String> subscriptionIds) {
        ObjectNode body = objectMapper.createObjectNode();
        ArrayNode subs = body.putArray("subscription_ids");
        for (String id : subscriptionIds) {
            subs.add(id);
        }
        JsonNode root = send(
                "POST",
                "/customers/" + URLEncoder.encode(customerId, StandardCharsets.UTF_8) + "/portal-sessions",
                body
        );
        String overview = root.path("data").path("urls").path("general").path("overview").asText("");
        if (overview.isBlank()) {
            throw providerError();
        }
        return overview;
    }

    @Override
    public void cancelSubscriptionImmediately(String subscriptionId) {
        ObjectNode body = objectMapper.createObjectNode();
        body.put("effective_from", "immediately");
        send("POST", "/subscriptions/" + URLEncoder.encode(subscriptionId, StandardCharsets.UTF_8) + "/cancel", body);
    }

    @Override
    public void verifyWebhookSignature(String signatureHeader, byte[] rawBody, Instant now) {
        PaddleSignatureVerifier.verify(
                signatureHeader,
                rawBody,
                properties.paddleWebhookSecret(),
                now,
                properties.paddleWebhookMaxAgeSeconds()
        );
    }

    private JsonNode send(String method, String path, JsonNode body) {
        if (!hasText(properties.paddleApiKey())) {
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "billing-not-configured",
                    "Pagamenti non configurati",
                    "Il provider di pagamento non è ancora configurato."
            );
        }
        try {
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(properties.effectivePaddleApiBaseUrl() + path))
                    .timeout(HTTP_TIMEOUT)
                    .header("Authorization", "Bearer " + properties.paddleApiKey().trim())
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(
                            objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                log.warn("Paddle API call failed method={} status={} errorCode={}",
                        method, response.statusCode(), extractErrorCode(response.body()));
                throw providerError();
            }
            String text = response.body();
            return text == null || text.isBlank() ? objectMapper.createObjectNode() : objectMapper.readTree(text);
        } catch (IOException ex) {
            log.warn("Paddle API unreachable method={} reason={}", method, ex.getClass().getSimpleName());
            throw providerError();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw providerError();
        }
    }

    private static ApiProblemException providerError() {
        return new ApiProblemException(
                HttpStatus.BAD_GATEWAY,
                "billing-provider-error",
                "Errore del provider di pagamento",
                "Il servizio di pagamento non ha risposto correttamente. Riprova tra qualche istante."
        );
    }

    private String extractErrorCode(String responseBody) {
        if (!hasText(responseBody)) {
            return "unknown";
        }
        try {
            String code = objectMapper.readTree(responseBody).path("error").path("code").asText("").trim();
            if (code.isEmpty() || code.length() > 64 || !code.matches("[a-zA-Z0-9_.-]+")) {
                return "unknown";
            }
            return code;
        } catch (IOException ex) {
            return "unknown";
        }
    }

    private static boolean isHttpsUrl(String url) {
        return hasText(url) && url.trim().toLowerCase(Locale.ROOT).startsWith("https://");
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String trimTrailingSlash(String url) {
        return url != null && url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
