package study.ancora.billing;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.equalToJson;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathMatching;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Fase 15 — Paddle Billing v2 + motore entitlement (docs/pro.md §7.1.2):
 * checkout, webhook firmati idempotenti e ordinati, Pass Sessione 90 giorni, rimborsi, zero lock-in al downgrade,
 * eliminazione GDPR con cancellazione abbonamento, Customer Portal, grant Admin con audit e isolamento multiutente.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class BillingPaddleAndEntitlementIntegrationTest {

    private static final long GIB = 1024L * 1024L * 1024L;
    private static final String PADDLE_API_KEY = "pdl_sdbx_apikey_01testbillingkeyabcdef";
    private static final String WEBHOOK_SECRET = "pdl_ntfset_01testwebhooksecret0123456";
    private static final String USER_PASS = "PasswordFase15Sicura!";

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());
    static final MutableClock TEST_CLOCK = new MutableClock(Instant.parse("2026-11-26T10:00:00Z"));

    static {
        WIREMOCK.start();
    }

    @DynamicPropertySource
    static void registerMockUrls(DynamicPropertyRegistry registry) {
        String base = "http://127.0.0.1:" + WIREMOCK.port();
        registry.add("ancora.billing.provider", () -> "paddle");
        registry.add("ancora.billing.paddle-api-base-url", () -> base + "/paddle");
        registry.add("ancora.billing.paddle-api-key", () -> PADDLE_API_KEY);
        registry.add("ancora.billing.paddle-client-token", () -> "test_clienttoken0001");
        registry.add("ancora.billing.paddle-webhook-secret", () -> WEBHOOK_SECRET);
        registry.add("ancora.billing.paddle-price-pro-monthly", () -> "pri_monthly");
        registry.add("ancora.billing.paddle-price-pro-annual", () -> "pri_annual");
        registry.add("ancora.billing.paddle-price-session-pass90d", () -> "pri_pass");
        registry.add("ancora.mail.mailgun-base-url", () -> base);
        registry.add("ancora.mail.mailgun-domain", () -> "ancora.study");
        registry.add("ancora.mail.mailgun-api-key", () -> "key-wiremock-billing");
        registry.add("ancora.storage.endpoint", () -> base);
        registry.add("ancora.storage.public-endpoint", () -> base);
        registry.add("ancora.storage.bucket", () -> "ancora-files");
    }

    @TestConfiguration
    static class ClockOverrideConfig {
        @Bean
        @Primary
        Clock testClock() {
            return TEST_CLOCK;
        }
    }

    @AfterAll
    static void stopWireMock() {
        WIREMOCK.stop();
    }

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private RateLimitService rateLimitService;
    @Autowired
    private BillingEntitlementService entitlementService;

    @BeforeEach
    void resetState() {
        TEST_CLOCK.setInstant(Instant.parse("2026-11-26T10:00:00Z"));
        WIREMOCK.resetAll();
        WIREMOCK.stubFor(post(urlPathMatching("/v3/.*/messages"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"id\":\"<msg@ancora>\",\"message\":\"Queued\"}")));
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM billing_webhook_events");
        jdbcTemplate.execute("DELETE FROM admin_audit_log");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void freeUserCheckoutSubscriptionLifecycleIdempotencyOutOfOrderAndZeroLockInDowngrade() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        rootLogger.addAppender(logCapture);
        try {
            AuthSession anna = createAndLogin("anna-pro@esempio.it");

            // Free: quote 2 GB / 5 GB
            mockMvc.perform(withSession(get("/api/v1/me"), anna))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.plan").value("free"))
                    .andExpect(jsonPath("$.planTier").value("free"))
                    .andExpect(jsonPath("$.storageQuotaBytes").value(2 * GIB))
                    .andExpect(jsonPath("$.videoQuotaBytes").value(5 * GIB));

            mockMvc.perform(withSession(get("/api/v1/billing/status"), anna))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.effectivePro").value(false))
                    .andExpect(jsonPath("$.billingProvider").value("paddle"))
                    .andExpect(jsonPath("$.checkoutEnabled").value(true))
                    .andExpect(jsonPath("$.paddleEnvironment").value("sandbox"))
                    .andExpect(jsonPath("$.plans.length()").value(3))
                    .andExpect(jsonPath("$.plans[2].planTier").value("session_pass_90d"))
                    .andExpect(jsonPath("$.plans[2].renewsAutomatically").value(false));

            // Checkout: POST /transactions con custom_data.user_id e price_id corretto
            WIREMOCK.stubFor(post(urlEqualTo("/paddle/transactions"))
                    .withHeader("Authorization", equalTo("Bearer " + PADDLE_API_KEY))
                    .willReturn(aResponse().withStatus(201).withHeader("Content-Type", "application/json")
                            .withBody("{\"data\":{\"id\":\"txn_01abc\",\"checkout\":{\"url\":\"http://localhost:5173/billing/checkout?_ptxn=txn_01abc\"}}}")));
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/billing/checkout"), anna)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"planTier\":\"pro_monthly\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.transactionId").value("txn_01abc"))
                    .andExpect(jsonPath("$.mode").value("paddle_overlay"))
                    .andExpect(jsonPath("$.paddleClientToken").value("test_clienttoken0001"));
            WIREMOCK.verify(postRequestedFor(urlEqualTo("/paddle/transactions"))
                    .withRequestBody(matchingJsonPath("$.custom_data.user_id", equalTo(anna.userId().toString())))
                    .withRequestBody(matchingJsonPath("$.items[0].price_id", equalTo("pri_monthly"))));

            // Utente Free con 3 GB usati: nuovo upload rifiutato con quota Free
            setStorageUsed(anna.userId(), 3 * GIB);
            initiateUpload(anna, "manuale.pdf", 1024 * 1024)
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("storage-quota-exceeded"));

            // Webhook subscription.created → upgrade immediato a Pro Mensile con quote 30/50 GB
            Instant t0 = TEST_CLOCK.instant();
            String created = subscriptionEvent("evt_sub_1", "subscription.created", t0, anna.userId(), "sub_01",
                    "active", "pri_monthly", t0, t0.plus(Duration.ofDays(30)), false, "ctm_anna");
            postWebhook(created).andExpect(status().isOk()).andExpect(jsonPath("$.duplicate").value(false));

            mockMvc.perform(withSession(get("/api/v1/me"), anna))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.plan").value("pro"))
                    .andExpect(jsonPath("$.planTier").value("pro_monthly"))
                    .andExpect(jsonPath("$.storageQuotaBytes").value(30 * GIB))
                    .andExpect(jsonPath("$.videoQuotaBytes").value(50 * GIB));

            // Lo stesso upload ora viene accettato da UploadService (quota Pro)
            stubS3CreateMultipartUpload();
            initiateUpload(anna, "manuale.pdf", 1024 * 1024)
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.uploadId").exists());

            // Idempotenza: stesso event_id reinviato → 200 duplicate, nessuna duplicazione
            postWebhook(created).andExpect(status().isOk()).andExpect(jsonPath("$.duplicate").value(true));
            assertThat(count("SELECT COUNT(*) FROM billing_subscriptions WHERE user_id = ?", anna.userId())).isEqualTo(1);
            assertThat(count("SELECT COUNT(*) FROM billing_webhook_events WHERE event_id = 'evt_sub_1'")).isEqualTo(1);
            assertThat(userRepository.findById(anna.userId()).orElseThrow().getBillingCustomerId()).isEqualTo("ctm_anna");

            // Disdetta a fine periodo: resta Pro fino a current_period_end
            postWebhook(subscriptionEvent("evt_sub_2", "subscription.updated", t0.plusSeconds(120), anna.userId(), "sub_01",
                    "active", "pri_monthly", t0, t0.plus(Duration.ofDays(30)), true, "ctm_anna"))
                    .andExpect(status().isOk());

            // Fuori ordine: evento più vecchio (past_due) non sovrascrive lo stato più recente
            postWebhook(subscriptionEvent("evt_sub_old", "subscription.past_due", t0.plusSeconds(60), anna.userId(), "sub_01",
                    "past_due", "pri_monthly", t0, t0.plus(Duration.ofDays(30)), false, "ctm_anna"))
                    .andExpect(status().isOk());
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT processing_state FROM billing_webhook_events WHERE event_id = 'evt_sub_old'", String.class))
                    .isEqualTo("ignored");

            mockMvc.perform(withSession(get("/api/v1/billing/status"), anna))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.effectivePro").value(true))
                    .andExpect(jsonPath("$.subscriptionStatus").value("active"))
                    .andExpect(jsonPath("$.cancelAtPeriodEnd").value(true))
                    .andExpect(jsonPath("$.renewsAutomatically").value(false))
                    .andExpect(jsonPath("$.canOpenPortal").value(true));

            // Documento esistente prima del downgrade + utente "vecchio" quasi inattivo
            DocumentEntity book = createDoc(anna.userId(), "Diritto Privato");
            UserEntity before = userRepository.findById(anna.userId()).orElseThrow();
            before.setLastActiveAt(Instant.parse("2025-10-01T00:00:00Z"));
            before.setInactivityWarnedAt(Instant.parse("2026-10-01T00:00:00Z"));
            userRepository.save(before);

            // subscription.canceled → rientro a Free pulito, zero lock-in, inattività azzerata (F-08)
            TEST_CLOCK.advance(Duration.ofMinutes(5));
            postWebhook(subscriptionEvent("evt_sub_3", "subscription.canceled", TEST_CLOCK.instant(), anna.userId(), "sub_01",
                    "canceled", "pri_monthly", t0, t0.plus(Duration.ofDays(30)), false, "ctm_anna"))
                    .andExpect(status().isOk());

            UserEntity after = userRepository.findById(anna.userId()).orElseThrow();
            assertThat(after.getPlan()).isEqualTo("free");
            assertThat(after.getPlanTier()).isEqualTo("free");
            assertThat(after.getInactivityWarnedAt()).isNull();
            assertThat(after.getLastActiveAt()).isEqualTo(TEST_CLOCK.instant().truncatedTo(ChronoUnit.MICROS));

            mockMvc.perform(withSession(get("/api/v1/documents/" + book.getId()), anna))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.title").value("Diritto Privato"));

            byte[] zip = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/me/export"), anna))
                    .andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray();
            assertThat(listZipEntries(zip)).contains("billing_summary.json", "account.json", "flashcards.csv");
            String billingSummary = readZipEntry(zip, "billing_summary.json");
            assertThat(billingSummary).contains("\"plan\" : \"free\"").contains("pro_monthly").doesNotContain("ctm_anna");

            initiateUpload(anna, "nuovo.pdf", 1024 * 1024)
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("storage-quota-exceeded"));

            // Email transazionali: attivazione Pro + rientro a Free
            List<String> mails = WIREMOCK.findAll(postRequestedFor(urlPathMatching("/v3/.*/messages"))).stream()
                    .map(r -> r.getBodyAsString()).toList();
            assertThat(mails).anyMatch(body -> body.contains("Benvenuto+in+Ancora+Pro"));
            assertThat(mails).anyMatch(body -> body.contains("Sei+tornato+al+Piano+Free"));

            // NF-12: nessun segreto Paddle nei log
            for (ILoggingEvent ev : logCapture.list) {
                assertThat(ev.getFormattedMessage()).doesNotContain(PADDLE_API_KEY).doesNotContain(WEBHOOK_SECRET);
            }
        } finally {
            rootLogger.detachAppender(logCapture);
        }
    }

    @Test
    void sessionPassActivatesFor90DaysStacksWithoutLosingDaysExpiresAndRefundRevokes() throws Exception {
        AuthSession luca = createAndLogin("luca-pass@esempio.it");
        Instant t0 = TEST_CLOCK.instant();

        postWebhook(transactionEvent("evt_txn_1", t0, luca.userId(), "txn_pass_1", "pri_pass")).andExpect(status().isOk());
        mockMvc.perform(withSession(get("/api/v1/billing/status"), luca))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effectivePro").value(true))
                .andExpect(jsonPath("$.planTier").value("session_pass_90d"))
                .andExpect(jsonPath("$.renewsAutomatically").value(false))
                .andExpect(jsonPath("$.planExpiresAt").value(t0.plus(Duration.ofDays(90)).toString()));

        // Stessa transazione con event_id diverso: nessuna estensione
        postWebhook(transactionEvent("evt_txn_1_retry", t0, luca.userId(), "txn_pass_1", "pri_pass")).andExpect(status().isOk());
        assertThat(userRepository.findById(luca.userId()).orElseThrow().getPlanExpiresAt()).isEqualTo(t0.plus(Duration.ofDays(90)));

        // Secondo acquisto dopo 10 giorni: estende a 180 giorni senza perdere giorni
        TEST_CLOCK.advance(Duration.ofDays(10));
        postWebhook(transactionEvent("evt_txn_2", TEST_CLOCK.instant(), luca.userId(), "txn_pass_2", "pri_pass"))
                .andExpect(status().isOk());
        assertThat(userRepository.findById(luca.userId()).orElseThrow().getPlanExpiresAt()).isEqualTo(t0.plus(Duration.ofDays(180)));

        // Una transazione di abbonamento non crea Pass
        postWebhook(objectMapper.writeValueAsString(eventEnvelope("evt_txn_sub", "transaction.completed", TEST_CLOCK.instant(),
                objectMapper.createObjectNode().put("id", "txn_sub_9").put("subscription_id", "sub_x")
                        .put("customer_id", "ctm_luca"))))
                .andExpect(status().isOk());

        // Oltre la scadenza: downgrade automatico a Free
        TEST_CLOCK.setInstant(t0.plus(Duration.ofDays(181)));
        assertThat(entitlementService.expireElapsedEntitlements()).isGreaterThanOrEqualTo(1);
        mockMvc.perform(withSession(get("/api/v1/me"), luca))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan").value("free"))
                .andExpect(jsonPath("$.storageQuotaBytes").value(2 * GIB));

        // Rimborso: pending_approval ignorato, approved revoca subito il Pass
        AuthSession sara = createAndLogin("sara-refund@esempio.it");
        Instant t1 = TEST_CLOCK.instant();
        postWebhook(transactionEvent("evt_txn_3", t1, sara.userId(), "txn_pass_3", "pri_pass")).andExpect(status().isOk());
        assertThat(entitlementService.isEffectivePro(sara.userId())).isTrue();

        postWebhook(adjustmentEvent("evt_adj_1", "adjustment.created", t1.plusSeconds(30), "txn_pass_3", "pending_approval"))
                .andExpect(status().isOk());
        assertThat(entitlementService.isEffectivePro(sara.userId())).isTrue();

        postWebhook(adjustmentEvent("evt_adj_2", "adjustment.updated", t1.plusSeconds(90), "txn_pass_3", "approved"))
                .andExpect(status().isOk());
        assertThat(entitlementService.isEffectivePro(sara.userId())).isFalse();
        assertThat(jdbcTemplate.queryForObject(
                "SELECT status FROM billing_subscriptions WHERE external_transaction_id = 'txn_pass_3'", String.class))
                .isEqualTo("refunded");
    }

    @Test
    void customerPortalAndGdprDeleteCancelsActiveSubscriptionEvenWhenPaddleFails() throws Exception {
        AuthSession giulia = createAndLogin("giulia-delete@esempio.it");
        Instant t0 = TEST_CLOCK.instant();
        postWebhook(subscriptionEvent("evt_g_1", "subscription.created", t0, giulia.userId(), "sub_giulia",
                "active", "pri_annual", t0, t0.plus(Duration.ofDays(365)), false, "ctm_giulia"))
                .andExpect(status().isOk());
        assertThat(userRepository.findById(giulia.userId()).orElseThrow().getPlanTier()).isEqualTo("pro_annual");

        // Customer Portal: POST /customers/{id}/portal-sessions
        WIREMOCK.stubFor(post(urlEqualTo("/paddle/customers/ctm_giulia/portal-sessions"))
                .willReturn(aResponse().withStatus(201).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":{\"urls\":{\"general\":{\"overview\":\"https://customer-portal.paddle.com/cpl_01\"}}}}")));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/billing/portal"), giulia))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.portalUrl").value("https://customer-portal.paddle.com/cpl_01"));
        WIREMOCK.verify(postRequestedFor(urlEqualTo("/paddle/customers/ctm_giulia/portal-sessions"))
                .withRequestBody(matchingJsonPath("$.subscription_ids[0]", equalTo("sub_giulia"))));

        // Doppio abbonamento ricorrente bloccato
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/billing/checkout"), giulia)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"planTier\":\"pro_monthly\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("subscription-already-active"));

        // F-04: DELETE /me cancella subito l'abbonamento su Paddle
        WIREMOCK.stubFor(post(urlEqualTo("/paddle/subscriptions/sub_giulia/cancel"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json").withBody("{\"data\":{}}")));
        mockMvc.perform(withSession(delete("/api/v1/me"), giulia)).andExpect(status().isNoContent());
        WIREMOCK.verify(postRequestedFor(urlEqualTo("/paddle/subscriptions/sub_giulia/cancel"))
                .withRequestBody(equalToJson("{\"effective_from\":\"immediately\"}")));
        assertThat(userRepository.findById(giulia.userId())).isEmpty();

        // Paddle irraggiungibile: l'eliminazione GDPR procede comunque e l'admin riceve un avviso
        AuthSession piero = createAndLogin("piero-delete@esempio.it");
        postWebhook(subscriptionEvent("evt_p_1", "subscription.created", t0, piero.userId(), "sub_piero",
                "active", "pri_monthly", t0, t0.plus(Duration.ofDays(30)), false, "ctm_piero"))
                .andExpect(status().isOk());
        WIREMOCK.stubFor(post(urlEqualTo("/paddle/subscriptions/sub_piero/cancel"))
                .willReturn(aResponse().withStatus(500)));
        mockMvc.perform(withSession(delete("/api/v1/me"), piero)).andExpect(status().isNoContent());
        assertThat(userRepository.findById(piero.userId())).isEmpty();
        WIREMOCK.verify(postRequestedFor(urlPathMatching("/v3/.*/messages"))
                .withRequestBody(containing("sub_piero"))
                .withRequestBody(containing("admin-alerts%40ancora.study")));
    }

    @Test
    void adminGrantAndRevokeWithAuditForbiddenForNonAdminAndMultiUserIsolation() throws Exception {
        AuthSession admin = createAndLogin("admin-f15@esempio.it");
        UserEntity adminEntity = userRepository.findById(admin.userId()).orElseThrow();
        adminEntity.setRole("admin");
        userRepository.save(adminEntity);
        admin = login("admin-f15@esempio.it");
        AuthSession beta = createAndLogin("beta-tester@esempio.it");
        AuthSession other = createAndLogin("other-free@esempio.it");

        mockMvc.perform(withSession(patch("/api/v1/admin/users/" + beta.userId() + "/plan"), other)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\":\"pro\"}"))
                .andExpect(status().isForbidden());

        Instant expires = TEST_CLOCK.instant().plus(Duration.ofDays(30));
        mockMvc.perform(withSession(patch("/api/v1/admin/users/" + beta.userId() + "/plan"), admin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "plan", "pro", "expiresAt", expires.toString(), "note", "Beta tester Fase 15"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan").value("pro"))
                .andExpect(jsonPath("$.planTier").value("admin_comp"))
                .andExpect(jsonPath("$.planExpiresAt").value(expires.toString()));

        // Isolamento: l'altro utente resta Free con quote Free
        mockMvc.perform(withSession(get("/api/v1/me"), other))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan").value("free"))
                .andExpect(jsonPath("$.storageQuotaBytes").value(2 * GIB));
        mockMvc.perform(withSession(get("/api/v1/me"), beta))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan").value("pro"))
                .andExpect(jsonPath("$.storageQuotaBytes").value(30 * GIB));

        mockMvc.perform(withSession(get("/api/v1/admin/metrics"), admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.proUsersCount").value(1))
                .andExpect(jsonPath("$.sessionPassUsersCount").value(0));

        mockMvc.perform(withSession(get("/api/v1/admin/users"), admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.email == 'beta-tester@esempio.it')].planTier").value("admin_comp"));

        mockMvc.perform(withSession(patch("/api/v1/admin/users/" + beta.userId() + "/plan"), admin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\":\"free\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.plan").value("free"));

        mockMvc.perform(withSession(patch("/api/v1/admin/users/" + beta.userId() + "/plan"), admin)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\":\"platinum\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-plan"));

        List<String> actions = jdbcTemplate.queryForList(
                "SELECT action FROM admin_audit_log WHERE target_id = ? ORDER BY created_at ASC",
                String.class, beta.userId().toString());
        assertThat(actions).containsExactly("user.plan_grant", "user.plan_revoke");

        // Eliminazione da console Admin di un utente con abbonamento Paddle ricorrente attivo:
        // disdice subito su Paddle (post-commit) e registra user.delete nell'audit con zero PII
        AuthSession paidUser = createAndLogin("paid-admin-delete@esempio.it");
        Instant t0 = TEST_CLOCK.instant();
        postWebhook(subscriptionEvent("evt_adm_del_1", "subscription.created", t0, paidUser.userId(), "sub_adm_del",
                "active", "pri_monthly", t0, t0.plus(Duration.ofDays(30)), false, "ctm_adm_del"))
                .andExpect(status().isOk());
        WIREMOCK.stubFor(post(urlEqualTo("/paddle/subscriptions/sub_adm_del/cancel"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":{\"id\":\"sub_adm_del\",\"status\":\"canceled\"}}")));

        mockMvc.perform(withSession(delete("/api/v1/admin/users/" + paidUser.userId()), admin))
                .andExpect(status().isNoContent());

        assertThat(userRepository.findById(paidUser.userId())).isEmpty();
        WIREMOCK.verify(postRequestedFor(urlEqualTo("/paddle/subscriptions/sub_adm_del/cancel"))
                .withRequestBody(equalToJson("{\"effective_from\":\"immediately\"}")));
        String deleteDetails = jdbcTemplate.queryForObject(
                "SELECT details::text FROM admin_audit_log WHERE action = 'user.delete' AND target_id = ?",
                String.class, paidUser.userId().toString());
        JsonNode deleteDetailsNode = objectMapper.readTree(deleteDetails);
        assertThat(deleteDetailsNode.get("previousPlan").asText()).isEqualTo("pro");
        assertThat(deleteDetailsNode.get("previousTier").asText()).isEqualTo("pro_monthly");
        assertThat(deleteDetailsNode.get("hadRecurringSubscription").asBoolean()).isTrue();
        assertThat(deleteDetails).doesNotContain("paid-admin-delete@esempio.it");
    }

    @Test
    void webhookRejectsMissingOrInvalidSignatureAndUnknownEventsAreIgnored() throws Exception {
        String body = objectMapper.writeValueAsString(eventEnvelope("evt_x", "subscription.created", TEST_CLOCK.instant(),
                objectMapper.createObjectNode().put("id", "sub_x")));

        // Config pubblica per il Default Payment Link: accessibile senza sessione, solo valori non segreti
        String publicConfig = mockMvc.perform(get("/api/v1/billing/public-config"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.billingProvider").value("paddle"))
                .andExpect(jsonPath("$.paddleEnvironment").value("sandbox"))
                .andExpect(jsonPath("$.paddleClientToken").value("test_clienttoken0001"))
                .andReturn().getResponse().getContentAsString();
        assertThat(publicConfig).doesNotContain(PADDLE_API_KEY).doesNotContain(WEBHOOK_SECRET);

        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/billing/webhooks/paddle")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("webhook-signature-missing"));

        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/billing/webhooks/paddle")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Paddle-Signature", "ts=" + TEST_CLOCK.instant().getEpochSecond() + ";h1=deadbeefdeadbeefdeadbeef")
                        .content(body))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("webhook-signature-invalid"));
        assertThat(count("SELECT COUNT(*) FROM billing_webhook_events")).isZero();

        String unknown = objectMapper.writeValueAsString(eventEnvelope("evt_unknown", "customer.updated", TEST_CLOCK.instant(),
                objectMapper.createObjectNode().put("id", "ctm_x")));
        postWebhook(unknown).andExpect(status().isOk());
        assertThat(jdbcTemplate.queryForObject(
                "SELECT processing_state FROM billing_webhook_events WHERE event_id = 'evt_unknown'", String.class))
                .isEqualTo("ignored");

        postWebhook("{\"event_type\":\"subscription.created\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-webhook-payload"));
    }

    // =========================================================================
    // Helper
    // =========================================================================

    private ResultActions postWebhook(String json) throws Exception {
        byte[] raw = json.getBytes(StandardCharsets.UTF_8);
        String signature = PaddleSignatureVerifier.buildHeader(TEST_CLOCK.instant().getEpochSecond(), raw, WEBHOOK_SECRET);
        return mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/billing/webhooks/paddle")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Paddle-Signature", signature)
                .content(raw));
    }

    private ObjectNode eventEnvelope(String eventId, String type, Instant occurredAt, ObjectNode data) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("event_id", eventId);
        root.put("event_type", type);
        root.put("occurred_at", occurredAt.toString());
        root.put("notification_id", "ntf_" + eventId);
        root.set("data", data);
        return root;
    }

    private String subscriptionEvent(
            String eventId, String type, Instant occurredAt, UUID userId, String subId, String status,
            String priceId, Instant periodStart, Instant periodEnd, boolean scheduledCancel, String customerId
    ) throws Exception {
        ObjectNode data = objectMapper.createObjectNode();
        data.put("id", subId);
        data.put("status", status);
        data.put("customer_id", customerId);
        data.putObject("custom_data").put("user_id", userId.toString());
        data.putArray("items").addObject().putObject("price").put("id", priceId);
        ObjectNode period = data.putObject("current_billing_period");
        period.put("starts_at", periodStart.toString());
        period.put("ends_at", periodEnd.toString());
        if (scheduledCancel) {
            data.putObject("scheduled_change").put("action", "cancel").put("effective_at", periodEnd.toString());
        } else {
            data.putNull("scheduled_change");
        }
        return objectMapper.writeValueAsString(eventEnvelope(eventId, type, occurredAt, data));
    }

    private String transactionEvent(String eventId, Instant occurredAt, UUID userId, String txnId, String priceId) throws Exception {
        ObjectNode data = objectMapper.createObjectNode();
        data.put("id", txnId);
        data.put("status", "completed");
        data.put("customer_id", "ctm_" + userId.toString().substring(0, 8));
        data.putNull("subscription_id");
        data.putObject("custom_data").put("user_id", userId.toString());
        data.putArray("items").addObject().put("price_id", priceId).put("quantity", 1);
        return objectMapper.writeValueAsString(eventEnvelope(eventId, "transaction.completed", occurredAt, data));
    }

    private String adjustmentEvent(String eventId, String type, Instant occurredAt, String txnId, String adjStatus) throws Exception {
        ObjectNode data = objectMapper.createObjectNode();
        data.put("id", "adj_" + eventId);
        data.put("action", "refund");
        data.put("status", adjStatus);
        data.put("transaction_id", txnId);
        return objectMapper.writeValueAsString(eventEnvelope(eventId, type, occurredAt, data));
    }

    private ResultActions initiateUpload(AuthSession s, String filename, long size) throws Exception {
        return mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/uploads"), s)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                        "filename", filename, "sizeBytes", size, "contentType", "application/pdf"))));
    }

    private void stubS3CreateMultipartUpload() {
        WIREMOCK.stubFor(post(urlPathMatching("/ancora-files/users/.*"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/xml")
                        .withBody("""
                                <?xml version="1.0" encoding="UTF-8"?>
                                <InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
                                  <Bucket>ancora-files</Bucket>
                                  <Key>users/key/manuale.pdf</Key>
                                  <UploadId>upload-id-fase15</UploadId>
                                </InitiateMultipartUploadResult>
                                """)));
    }

    private void setStorageUsed(UUID userId, long bytes) {
        UserEntity user = userRepository.findById(userId).orElseThrow();
        user.setStorageUsedBytes(bytes);
        userRepository.save(user);
    }

    private long count(String sql, Object... args) {
        Long value = jdbcTemplate.queryForObject(sql, Long.class, args);
        return value == null ? 0L : value;
    }

    private DocumentEntity createDoc(UUID userId, String title) {
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore");
        doc.setLanguage("it");
        doc.setSearchConfig("italian");
        doc.setOriginalFormat("epub");
        doc.setRenderKind("ebook");
        doc.setStatus("ready");
        doc.setExtractedText("Testo del libro");
        doc.setSizeBytes(4096L);
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        return documentRepository.save(doc);
    }

    private AuthSession createAndLogin(String email) throws Exception {
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName("Tester");
        user.setPasswordHash(passwordEncoder.encode(USER_PASS));
        user.setEmailVerifiedAt(now);
        user.setLocale("it");
        user.setRole("user");
        user.setStatus("active");
        user.setPlan("free");
        user.setAgeConfirmedAt(now);
        user.setTermsAcceptedAt(now);
        user.setLastActiveAt(now);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);
        userRepository.save(user);

        UserSettingsEntity settings = new UserSettingsEntity();
        settings.setUserId(user.getId());
        settings.setUpdatedAt(now);
        settingsRepository.save(settings);
        return login(email);
    }

    private AuthSession login(String email) throws Exception {
        UUID userId = userRepository.findByEmailIgnoreCase(email).orElseThrow().getId();
        MvcResult csrfRes = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/csrf"))
                .andExpect(status().isOk()).andReturn();
        Cookie csrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        MvcResult loginRes = mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/auth/login")
                        .cookie(csrfCookie)
                        .header("X-XSRF-TOKEN", csrfCookie.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("email", email, "password", USER_PASS))))
                .andExpect(status().isOk()).andReturn();
        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        Cookie updatedCsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie activeCsrf = updatedCsrf != null ? updatedCsrf : csrfCookie;
        return new AuthSession(userId, sessionCookie, activeCsrf, activeCsrf.getValue());
    }

    private static MockHttpServletRequestBuilder withSession(MockHttpServletRequestBuilder req, AuthSession s) {
        return req.cookie(s.sessionCookie(), s.csrfCookie()).header("X-XSRF-TOKEN", s.csrfToken());
    }

    private static List<String> listZipEntries(byte[] zipBytes) throws Exception {
        List<String> names = new ArrayList<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                names.add(entry.getName());
            }
        }
        return names;
    }

    private static String readZipEntry(byte[] zipBytes, String name) throws Exception {
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.getName().equals(name)) {
                    return new String(zis.readAllBytes(), StandardCharsets.UTF_8);
                }
            }
        }
        return "";
    }

    private record AuthSession(UUID userId, Cookie sessionCookie, Cookie csrfCookie, String csrfToken) {
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        void setInstant(Instant instant) {
            current.set(instant);
        }

        void advance(Duration delta) {
            current.updateAndGet(prev -> prev.plus(delta));
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }
}
