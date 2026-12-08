package study.ancora.billing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.logging.LogSanitizer;
import study.ancora.system.AppProperties;

/**
 * Verifica firma webhook Paddle Billing v2 (docs/pro.md §7.1.1) e guardrail fail-closed del provider.
 */
class PaddleWebhookSignatureUnitTest {

    private static final String SECRET = "pdl_ntfset_01testsecretvalue0000000000";
    private static final String OLD_SECRET = "pdl_ntfset_01rotatedoldsecret111111111";
    private static final Instant NOW = Instant.parse("2026-11-26T10:00:00Z");
    private static final byte[] BODY =
            "{\"event_id\":\"evt_01\",\"event_type\":\"subscription.created\"}".getBytes(StandardCharsets.UTF_8);

    @Test
    void acceptsValidSingleH1Signature() {
        String header = PaddleSignatureVerifier.buildHeader(NOW.getEpochSecond(), BODY, SECRET);
        assertThatCode(() -> PaddleSignatureVerifier.verify(header, BODY, SECRET, NOW, 300)).doesNotThrowAnyException();
    }

    @Test
    void acceptsMultipleH1DuringSecretRotation() {
        long ts = NOW.getEpochSecond();
        String oldH1 = PaddleSignatureVerifier.computeHex(ts, BODY, OLD_SECRET);
        String newH1 = PaddleSignatureVerifier.computeHex(ts, BODY, SECRET);
        String header = "ts=" + ts + ";h1=" + oldH1 + ";h1=" + newH1;
        assertThatCode(() -> PaddleSignatureVerifier.verify(header, BODY, SECRET, NOW, 300)).doesNotThrowAnyException();
    }

    @Test
    void rejectsTamperedSignatureWith401() {
        String header = PaddleSignatureVerifier.buildHeader(NOW.getEpochSecond(), BODY, SECRET);
        String tampered = header.substring(0, header.length() - 1) + (header.endsWith("0") ? "1" : "0");
        assertProblem(() -> PaddleSignatureVerifier.verify(tampered, BODY, SECRET, NOW, 300),
                HttpStatus.UNAUTHORIZED, "webhook-signature-invalid");
    }

    @Test
    void rejectsBodyAlteredByOneByteWith401() {
        String header = PaddleSignatureVerifier.buildHeader(NOW.getEpochSecond(), BODY, SECRET);
        byte[] altered = BODY.clone();
        altered[altered.length - 2] = (byte) (altered[altered.length - 2] + 1);
        assertProblem(() -> PaddleSignatureVerifier.verify(header, altered, SECRET, NOW, 300),
                HttpStatus.UNAUTHORIZED, "webhook-signature-invalid");
    }

    @Test
    void rejectsExpiredTimestampOlderThanFiveMinutesWith401() {
        long staleTs = NOW.minusSeconds(301).getEpochSecond();
        String header = PaddleSignatureVerifier.buildHeader(staleTs, BODY, SECRET);
        assertProblem(() -> PaddleSignatureVerifier.verify(header, BODY, SECRET, NOW, 300),
                HttpStatus.UNAUTHORIZED, "webhook-signature-expired");
    }

    @Test
    void rejectsMissingOrMalformedHeaderWith400() {
        assertProblem(() -> PaddleSignatureVerifier.verify(null, BODY, SECRET, NOW, 300),
                HttpStatus.BAD_REQUEST, "webhook-signature-missing");
        assertProblem(() -> PaddleSignatureVerifier.verify("  ", BODY, SECRET, NOW, 300),
                HttpStatus.BAD_REQUEST, "webhook-signature-missing");
        assertProblem(() -> PaddleSignatureVerifier.verify("ts=abc;h1=00", BODY, SECRET, NOW, 300),
                HttpStatus.BAD_REQUEST, "webhook-signature-malformed");
        assertProblem(() -> PaddleSignatureVerifier.verify("ts=" + NOW.getEpochSecond(), BODY, SECRET, NOW, 300),
                HttpStatus.BAD_REQUEST, "webhook-signature-malformed");
    }

    @Test
    void failsClosedWhenSecretIsNotConfigured() {
        String header = PaddleSignatureVerifier.buildHeader(NOW.getEpochSecond(), BODY, SECRET);
        assertProblem(() -> PaddleSignatureVerifier.verify(header, BODY, "", NOW, 300),
                HttpStatus.UNAUTHORIZED, "webhook-signature-invalid");
    }

    @Test
    void logSanitizerRedactsPaddleTokensAndSignatures() {
        String header = PaddleSignatureVerifier.buildHeader(NOW.getEpochSecond(), BODY, SECRET);
        String line = "key=pdl_sdbx_apikey_01hv8abcdefghijk secret=" + SECRET + " sig=" + header;
        String sanitized = LogSanitizer.sanitizeText(line);
        assertThat(sanitized)
                .doesNotContain("pdl_sdbx_apikey_01hv8abcdefghijk")
                .doesNotContain(SECRET)
                .doesNotContain(header)
                .contains("[REDACTED]");
        assertThat(LogSanitizer.isSensitiveFieldName("Paddle-Signature")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("webhook_secret")).isTrue();
    }

    @Test
    void mockProviderIsBlockedInProductionAndUnknownProviderFailsStartup() {
        ObjectMapper mapper = new ObjectMapper();
        BillingProperties mock = props("mock");
        assertThatThrownBy(() -> BillingConfig.createProvider(mock, app("production"), mapper))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("mock");
        assertThat(BillingConfig.createProvider(mock, app("local-docker"), mapper)).isInstanceOf(MockBillingProvider.class);
        assertThat(BillingConfig.createProvider(props("paddle"), app("production"), mapper)).isInstanceOf(PaddleBillingProvider.class);
        assertThat(BillingConfig.createProvider(props("disabled"), app("production"), mapper)).isInstanceOf(DisabledBillingProvider.class);
        assertThatThrownBy(() -> BillingConfig.createProvider(props("stripe"), app("production"), mapper))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void mockSyntheticEventsPassTheSameVerification() {
        MockBillingProvider mock = new MockBillingProvider(props("mock"), "http://localhost:5173/");
        String header = mock.signSyntheticEvent(BODY, NOW);
        assertThatCode(() -> mock.verifyWebhookSignature(header, BODY, NOW)).doesNotThrowAnyException();
        BillingProvider.CheckoutTransaction txn = mock.createCheckoutTransaction(null, "pro_monthly", null);
        assertThat(txn.transactionId()).startsWith("txn_mock_");
        assertThat(txn.checkoutUrl())
                .startsWith("http://localhost:5173/billing/checkout?mockTxn=txn_mock_")
                .endsWith("&plan=pro_monthly");
        assertThat(txn.mode()).isEqualTo("mock");
    }

    @Test
    void priceMappingAndServerSideCostComputation() {
        BillingProperties p = props("paddle");
        assertThat(p.tierForPriceId("pri_monthly")).isEqualTo(BillingPlans.TIER_PRO_MONTHLY);
        assertThat(p.tierForPriceId("pri_pass")).isEqualTo(BillingPlans.TIER_SESSION_PASS);
        assertThat(p.tierForPriceId("pri_unknown")).isNull();
        assertThat(p.priceIdForTier(BillingPlans.TIER_PRO_ANNUAL)).isEqualTo("pri_annual");
        assertThat(p.effectivePaddleApiBaseUrl()).isEqualTo("https://sandbox-api.paddle.com");
        assertThat(BillingPlans.precedenceRank(BillingPlans.TIER_ADMIN_COMP))
                .isLessThan(BillingPlans.precedenceRank(BillingPlans.TIER_SESSION_PASS));
        assertThat(BillingPlans.normalizeAiMode("PRO_INCLUDED")).isEqualTo("pro_included");
        assertThat(BillingPlans.normalizeAiMode("garbage")).isEqualTo("auto");
    }

    private static void assertProblem(Runnable action, HttpStatus status, String code) {
        assertThatThrownBy(action::run)
                .isInstanceOfSatisfying(ApiProblemException.class, ex -> {
                    assertThat(ex.getStatus()).isEqualTo(status);
                    assertThat(ex.getCode()).isEqualTo(code);
                });
    }

    private static AppProperties app(String env) {
        return new AppProperties("test", env, "http://localhost:5173", "http://localhost:3900", List.of("it", "en"));
    }

    static BillingProperties props(String provider) {
        return new BillingProperties(
                2_147_483_648L, 32_212_254_720L, 5_368_709_120L, 53_687_091_200L,
                provider, "sandbox", "", "pdl_sdbx_apikey_test", "test_client_token", SECRET,
                "pri_monthly", "pri_annual", "pri_pass",
                300, 72, 90,
                new BigDecimal("7.90"), new BigDecimal("59.00"), new BigDecimal("19.00"),
                new BillingProperties.ProAi("", "", "openai/gpt-4o-mini", 2_500_000L, 180, 2, 10, 45, 30, null),
                BillingProperties.FreeTrialAi.disabledDefaults()
        );
    }
}
