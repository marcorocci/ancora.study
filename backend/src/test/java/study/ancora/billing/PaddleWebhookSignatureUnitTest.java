package study.ancora.billing;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.absent;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import study.ancora.account.UserEntity;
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
    void paddleStartupWarnsOnDuplicatePriceIdsAndHandlesBlankPrices() {
        ObjectMapper mapper = new ObjectMapper();
        Logger configLogger = (Logger) LoggerFactory.getLogger(BillingConfig.class);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        configLogger.addAppender(logCapture);
        try {
            BillingProperties blankPrices = new BillingProperties(
                    2_147_483_648L, 32_212_254_720L, 5_368_709_120L, 53_687_091_200L,
                    "paddle", "sandbox", "", "pdl_sdbx_apikey_test", "test_client_token", SECRET,
                    "", null, "pri_pass",
                    300, 72, 90,
                    new BigDecimal("7.90"), new BigDecimal("59.00"), new BigDecimal("19.00"),
                    new BillingProperties.ProAi("", "", "openai/gpt-4o-mini", 2_500_000L, 180, 2, 10, 45, 30, null),
                    BillingProperties.FreeTrialAi.disabledDefaults()
            );
            assertThat(BillingConfig.createProvider(blankPrices, app("local-docker"), mapper))
                    .isInstanceOf(PaddleBillingProvider.class);
            assertThat(logCapture.list)
                    .noneMatch(ev -> ev.getFormattedMessage().contains("condividono lo stesso ID"));

            BillingProperties duplicatePrices = new BillingProperties(
                    2_147_483_648L, 32_212_254_720L, 5_368_709_120L, 53_687_091_200L,
                    "paddle", "sandbox", "", "pdl_sdbx_apikey_test", "test_client_token", SECRET,
                    "pri_same", "pri_annual", "pri_same",
                    300, 72, 90,
                    new BigDecimal("7.90"), new BigDecimal("59.00"), new BigDecimal("19.00"),
                    new BillingProperties.ProAi("", "", "openai/gpt-4o-mini", 2_500_000L, 180, 2, 10, 45, 30, null),
                    BillingProperties.FreeTrialAi.disabledDefaults()
            );
            BillingConfig.createProvider(duplicatePrices, app("local-docker"), mapper);
            assertThat(logCapture.list)
                    .anyMatch(ev -> ev.getFormattedMessage().contains("condividono lo stesso ID"));
        } finally {
            configLogger.detachAppender(logCapture);
        }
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

    @Test
    void paddleCheckoutOmitsNonHttpsUrlForLocalSandboxAndSendsHttpsUrlInProduction() {
        WireMockServer wireMock = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());
        wireMock.start();
        try {
            ObjectMapper mapper = new ObjectMapper();
            BillingProperties paddleProps = propsWithBaseUrl("http://127.0.0.1:" + wireMock.port());
            UserEntity user = new UserEntity();
            user.setId(UUID.randomUUID());

            wireMock.stubFor(post(urlEqualTo("/transactions"))
                    .willReturn(aResponse().withStatus(201).withHeader("Content-Type", "application/json")
                            .withBody("{\"data\":{\"id\":\"txn_local_1\",\"checkout\":{\"url\":\"https://demo.trycloudflare.com/billing/checkout?_ptxn=txn_local_1\"}}}")));

            PaddleBillingProvider localProvider =
                    new PaddleBillingProvider(paddleProps, "http://127.0.0.1:3000", mapper);
            BillingProvider.CheckoutTransaction localTxn =
                    localProvider.createCheckoutTransaction(user, BillingPlans.TIER_PRO_MONTHLY, "pri_monthly");
            assertThat(localTxn.transactionId()).isEqualTo("txn_local_1");
            wireMock.verify(postRequestedFor(urlEqualTo("/transactions"))
                    .withRequestBody(matchingJsonPath("$.items[0].price_id", equalTo("pri_monthly")))
                    .withRequestBody(matchingJsonPath("$.checkout", absent())));

            wireMock.resetRequests();
            PaddleBillingProvider prodProvider =
                    new PaddleBillingProvider(paddleProps, "https://app.ancora.study/", mapper);
            prodProvider.createCheckoutTransaction(user, BillingPlans.TIER_PRO_MONTHLY, "pri_monthly");
            wireMock.verify(postRequestedFor(urlEqualTo("/transactions"))
                    .withRequestBody(matchingJsonPath("$.checkout.url", equalTo("https://app.ancora.study/billing/checkout"))));
        } finally {
            wireMock.stop();
        }
    }

    @Test
    void paddleApiErrorLogsMachineErrorCodeWithoutLeakingSecrets() {
        WireMockServer wireMock = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());
        wireMock.start();
        Logger providerLogger = (Logger) LoggerFactory.getLogger(PaddleBillingProvider.class);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        providerLogger.addAppender(logCapture);
        try {
            ObjectMapper mapper = new ObjectMapper();
            BillingProperties paddleProps = propsWithBaseUrl("http://127.0.0.1:" + wireMock.port());
            UserEntity user = new UserEntity();
            user.setId(UUID.randomUUID());

            wireMock.stubFor(post(urlEqualTo("/transactions"))
                    .willReturn(aResponse().withStatus(400).withHeader("Content-Type", "application/json")
                            .withBody("{\"error\":{\"code\":\"transaction_default_checkout_url_not_set\",\"detail\":\"Missing default payment link\"}}")));

            PaddleBillingProvider provider =
                    new PaddleBillingProvider(paddleProps, "http://127.0.0.1:3000", mapper);
            assertProblem(
                    () -> provider.createCheckoutTransaction(user, BillingPlans.TIER_PRO_MONTHLY, "pri_monthly"),
                    HttpStatus.BAD_GATEWAY,
                    "billing-provider-error"
            );
            assertThat(logCapture.list)
                    .anySatisfy(ev -> assertThat(ev.getFormattedMessage())
                            .contains("status=400")
                            .contains("errorCode=transaction_default_checkout_url_not_set")
                            .doesNotContain("pdl_sdbx_apikey_test"));
        } finally {
            providerLogger.detachAppender(logCapture);
            wireMock.stop();
        }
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
        return propsWithBaseUrl(provider, "");
    }

    private static BillingProperties propsWithBaseUrl(String baseUrl) {
        return propsWithBaseUrl("paddle", baseUrl);
    }

    private static BillingProperties propsWithBaseUrl(String provider, String baseUrl) {
        return new BillingProperties(
                2_147_483_648L, 32_212_254_720L, 5_368_709_120L, 53_687_091_200L,
                provider, "sandbox", baseUrl, "pdl_sdbx_apikey_test", "test_client_token", SECRET,
                "pri_monthly", "pri_annual", "pri_pass",
                300, 72, 90,
                new BigDecimal("7.90"), new BigDecimal("59.00"), new BigDecimal("19.00"),
                new BillingProperties.ProAi("", "", "openai/gpt-4o-mini", 2_500_000L, 180, 2, 10, 45, 30, null),
                BillingProperties.FreeTrialAi.disabledDefaults()
        );
    }
}
