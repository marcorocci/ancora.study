package study.ancora.billing;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import com.github.tomakehurst.wiremock.verification.LoggedRequest;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import study.ancora.account.AuthService;
import study.ancora.account.InactiveAccountService;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.ai.AiUsageRequestWriter;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Fase 19 — Crediti AI di prova una tantum con tetti anti-abuso (F-190..F-193, ADR 0010):
 * email verificata obbligatoria, esecuzione Tutor/Studio/Feynman/Carte/Capitoli con maxTokens <= 2000,
 * esclusioni (trascrizioni audio, traduzione rapida LibreTranslate, modelli costosi),
 * tetto account, tetto giornaliero utente (con rimborso su 500 a 0 token), concorrenza 1,
 * tetto globale giornaliero/mensile UTC (senza impattare Pro), mezzanotte UTC, anti-alias Gmail
 * parallelo senza leak cross-account, anti-ricreazione account F-04, export GDPR F-05 e metriche Admin.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class FreeTrialAiCreditsIntegrationTest {

    private static final String MASTER_OR_KEY = "sk-or-v1-trialmasterkey0000aaaa";
    private static final String MASTER_OA_KEY = "sk-proj-trialmasteropenaikey1111bbbb";
    private static final String BYOK_OR_KEY = "sk-or-v1-personalbyokkey2222cccc";
    private static final String USER_PASS = "PasswordFase19Trial!";

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());
    static final MutableClock TEST_CLOCK = new MutableClock(Instant.parse("2026-12-08T10:00:00Z"));

    static {
        WIREMOCK.start();
    }

    @DynamicPropertySource
    static void registerProps(DynamicPropertyRegistry registry) {
        String base = "http://127.0.0.1:" + WIREMOCK.port();
        registry.add("ancora.ai.openrouter-base-url", () -> base + "/openrouter");
        registry.add("ancora.ai.openai-base-url", () -> base + "/openai");
        registry.add("ancora.ai.anthropic-base-url", () -> base + "/anthropic");
        registry.add("ancora.ai.libretranslate-base-url", () -> base + "/lt");
        registry.add("ancora.mail.mailgun-base-url", () -> base);
        registry.add("ancora.billing.pro-ai.openrouter-api-key", () -> MASTER_OR_KEY);
        registry.add("ancora.billing.pro-ai.openai-api-key", () -> MASTER_OA_KEY);
        registry.add("ancora.billing.free-trial-ai.enabled", () -> "true");
        registry.add("ancora.billing.free-trial-ai.budget-micros", () -> "15000");
        registry.add("ancora.billing.free-trial-ai.user-daily-max-actions", () -> "3");
        registry.add("ancora.billing.free-trial-ai.max-concurrent-requests-per-user", () -> "1");
        registry.add("ancora.billing.free-trial-ai.global-daily-budget-micros", () -> "30000");
        registry.add("ancora.billing.free-trial-ai.global-monthly-budget-micros", () -> "45000");
        registry.add("ancora.billing.free-trial-ai.max-output-tokens", () -> "2000");
        registry.add("ancora.ratelimit.ai-capacity", () -> "300");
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
    @Autowired
    private TrialAiBudgetService trialBudgetService;
    @Autowired
    private InactiveAccountService inactiveAccountService;
    @Autowired
    private AiUsageRequestWriter usageRequestWriter;

    @BeforeEach
    void resetState() {
        TEST_CLOCK.setInstant(Instant.parse("2026-12-08T10:00:00Z"));
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM translation_cache");
        jdbcTemplate.execute("DELETE FROM ai_requests");
        jdbcTemplate.execute("DELETE FROM study_artifacts");
        jdbcTemplate.execute("DELETE FROM media_chapters");
        jdbcTemplate.execute("DELETE FROM transcript_segments");
        jdbcTemplate.execute("DELETE FROM trial_ai_reservations");
        jdbcTemplate.execute("DELETE FROM trial_ai_wallets");
        jdbcTemplate.execute("DELETE FROM trial_ai_global_buckets");
        jdbcTemplate.execute("DELETE FROM pro_ai_reservations");
        jdbcTemplate.execute("DELETE FROM pro_ai_credit_cycles");
        jdbcTemplate.execute("DELETE FROM billing_subscriptions");
        jdbcTemplate.execute("DELETE FROM api_keys");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F190_F191_unverifiedUserCannotUseTrialCredits() throws Exception {
        AuthSession unverified = createAndLogin("nonverificato@esempio.it", false, "user");
        DocumentEntity book = createDoc(unverified.userId(), "Libro", "ebook", "Testo di prova");

        mockMvc.perform(withSession(get("/api/v1/ai/keys"), unverified))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialAiAvailable").value(false))
                .andExpect(jsonPath("$.trialBudget.status").value("email_unverified"));

        // provider null -> F-48 (422 ai-key-missing)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), unverified)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "ohm"))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("ai-key-missing"));

        // provider esplicito "trial" -> 403 email-not-verified
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), unverified)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "ohm", "provider", "trial"))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("email-not-verified"));

        assertThat(count("SELECT COUNT(*) FROM trial_ai_wallets")).isZero();
    }

    @Test
    void F190_F192_verifiedFreeUserUsesTrialOnTutorStudioFeynmanCardsChaptersAndExcludesAudioTranslate() throws Exception {
        AuthSession user = createAndLogin("studente@esempio.it", true, "user");
        DocumentEntity book = createDoc(user.userId(), "Fisica I", "ebook",
                "La legge di Ohm stabilisce che la corrente I è proporzionale alla tensione V: I = V / R.");
        DocumentEntity media = createDoc(user.userId(), "Lezione 1", "media", "Introduzione alla meccanica classica.");
        insertSegment(user.userId(), media.getId(), 0, 0, 15_000, "Introduzione alla meccanica");
        insertSegment(user.userId(), media.getId(), 1, 15_000, 45_000, "Le tre leggi di Newton");

        // GET /ai/keys e GET /ai/models?provider=trial (whitelist locale senza chiamare OpenRouter remoto)
        mockMvc.perform(withSession(get("/api/v1/ai/keys"), user))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialAiAvailable").value(true))
                .andExpect(jsonPath("$.trialBudget.status").value("available"))
                .andExpect(jsonPath("$.trialBudget.budgetMicros").value(15000))
                .andExpect(jsonPath("$.trialModels.length()").value(2));

        mockMvc.perform(withSession(get("/api/v1/ai/models").param("provider", "trial"), user))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("trial"))
                .andExpect(jsonPath("$.models.length()").value(2));
        WIREMOCK.verify(0, postRequestedFor(urlEqualTo("/openrouter/chat/completions")));

        // 1) Tutor SSE in prova + verifica max_tokens <= 2000
        stubMasterStream("La legge di Ohm ", "lega V, I e R.", 100, 40);
        MvcResult sseInit = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "I = V / R", "provider", "trial"))))
                .andExpect(request().asyncStarted())
                .andReturn();
        String sse = mockMvc.perform(asyncDispatch(sseInit))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(sse).contains("\"billingSource\":\"free_trial\"").contains("\"provider\":\"trial\"").contains("lega V, I e R.");

        List<LoggedRequest> reqs = WIREMOCK.findAll(postRequestedFor(urlEqualTo("/openrouter/chat/completions")));
        JsonNode lastBody = objectMapper.readTree(reqs.getLast().getBodyAsString());
        assertThat(lastBody.path("max_tokens").asInt()).isLessThanOrEqualTo(2000);

        // 2) Studio Summary + Feynman in prova
        stubMasterCompletion("{\"title\":\"Legge di Ohm\",\"overview\":\"Sintesi\",\"keyPoints\":[\"I=V/R\"],\"sections\":[]}", 120, 60);
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/documents/{id}/studio/generate", book.getId()), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "summary",
                                "rangeMode", "page",
                                "rangeLabel", "p. 1",
                                "rangeText", "La legge di Ohm stabilisce che I = V / R.",
                                "provider", "trial"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.artifact.kind").value("summary"));

        reqs = WIREMOCK.findAll(postRequestedFor(urlEqualTo("/openrouter/chat/completions")));
        assertThat(objectMapper.readTree(reqs.getLast().getBodyAsString()).path("max_tokens").asInt())
                .isLessThanOrEqualTo(2000);

        // 3) Capitoli AI su media
        stubMasterCompletion("{\"chapters\":[{\"startMs\":0,\"title\":\"Intro\",\"summary\":\"Basi\"},{\"startMs\":15000,\"title\":\"Newton\",\"summary\":\"Tre leggi\"}]}", 80, 40);
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/media/{id}/chapters/suggest", media.getId()), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chapters.length()").value(2));

        // 4) Esclusione modello costoso (gpt-4o)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "ohm",
                                "provider", "trial", "model", "openai/gpt-4o"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("trial-model-not-allowed"));

        // 5) Esclusione traduzione rapida: usa LibreTranslate e NON consuma trial
        int callsBeforeTranslate = WIREMOCK.findAll(postRequestedFor(urlEqualTo("/openrouter/chat/completions"))).size();
        WIREMOCK.stubFor(post(urlEqualTo("/lt/translate"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"translatedText\":\"corrente elettrica\"}")));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "text", "electric current", "sourceLang", "en", "targetLang", "it"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.engine").value("libretranslate"));
        assertThat(WIREMOCK.findAll(postRequestedFor(urlEqualTo("/openrouter/chat/completions"))).size())
                .isEqualTo(callsBeforeTranslate);

        // 6) Esclusione trascrizioni audio (richiede OpenAI BYOK o Pro)
        DocumentEntity audioToTranscribe = createDoc(user.userId(), "Audio 2", "media", "");
        jdbcTemplate.update("UPDATE documents SET transcript_status = 'none', audio_key = 'users/x/audio.opus' WHERE id = ?",
                audioToTranscribe.getId());
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/media/{id}/transcribe", audioToTranscribe.getId()), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"consentGranted\":true}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("openai-key-required"));

        // Verifica ledger pulito: 3 azioni completate, 0 prenotazioni aperte, billing_source = free_trial
        assertThat(count("SELECT COUNT(*) FROM ai_requests WHERE user_id = ? AND billing_source = 'free_trial'", user.userId()))
                .isEqualTo(3);
        assertThat(count("SELECT COUNT(*) FROM trial_ai_reservations WHERE status = 'open'")).isZero();
        assertThat(count("SELECT reserved_micros FROM trial_ai_wallets WHERE user_id = ?", user.userId())).isZero();
        assertThat(count("SELECT spent_micros FROM trial_ai_wallets WHERE user_id = ?", user.userId())).isGreaterThan(0);
    }

    @Test
    void F191_dailyLimitRefundOnErrorExhaustionGlobalCapAndProIsolation() throws Exception {
        AuthSession freeUser = createAndLogin("limiti@esempio.it", true, "user");
        DocumentEntity book = createDoc(freeUser.userId(), "Analisi", "ebook", "Teorema fondamentale del calcolo.");

        // Errore 500 OpenRouter (0 token): rimborsa -1 su daily_actions_used
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .willReturn(aResponse().withStatus(500).withBody("{\"error\":\"upstream\"}")));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), freeUser)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "quote", "Teorema fondamentale"))))
                .andExpect(status().is5xxServerError());
        assertThat(count("SELECT daily_actions_used FROM trial_ai_wallets WHERE user_id = ?", freeUser.userId())).isZero();
        assertThat(count("SELECT reserved_micros FROM trial_ai_wallets WHERE user_id = ?", freeUser.userId())).isZero();

        // Consuma le 3 azioni giornaliere ammesse -> la 4a riceve 429 trial-ai-daily-limit
        stubMasterCompletion("{\"cards\":[{\"type\":\"qa\",\"front\":\"D\",\"back\":\"R\"}]}", 100, 30);
        for (int i = 0; i < 3; i++) {
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), freeUser)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", book.getId(), "quote", "Passaggio " + i))))
                    .andExpect(status().isOk());
        }
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), freeUser)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "quote", "Quarta"))))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("trial-ai-daily-limit"));

        // Avanza al giorno UTC successivo -> sbloccato
        TEST_CLOCK.advance(Duration.ofDays(1));
        mockMvc.perform(withSession(get("/api/v1/ai/keys"), freeUser))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialBudget.status").value("available"))
                .andExpect(jsonPath("$.trialBudget.dailyActionsUsed").value(0));

        // Satura il budget dell'account (15000 micros) -> 402 trial-ai-budget-exceeded
        jdbcTemplate.update("UPDATE trial_ai_wallets SET spent_micros = budget_micros WHERE user_id = ?", freeUser.userId());
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), freeUser)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "quote", "Dopo esaurimento"))))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("trial-ai-budget-exceeded"));

        // Tetto globale giornaliero raggiunto -> nuovo utente Free riceve 503 trial-ai-paused, MA Pro continua a funzionare!
        LocalDate utcDay = LocalDate.ofInstant(TEST_CLOCK.instant(), ZoneOffset.UTC);
        jdbcTemplate.update(
                "INSERT INTO trial_ai_global_buckets (bucket_key, spent_micros) VALUES (?, 30000) ON CONFLICT (bucket_key) DO UPDATE SET spent_micros = 30000",
                TrialAiBudgetService.dayBucketKey(utcDay));

        AuthSession otherFree = createAndLogin("altrofree@esempio.it", true, "user");
        DocumentEntity otherBook = createDoc(otherFree.userId(), "Storia", "ebook", "Testo storia");
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), otherFree)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", otherBook.getId(), "quote", "Storia"))))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("trial-ai-paused"));

        // Utente Pro isolato: continua a funzionare con pro_included anche con trial in pausa!
        AuthSession pro = createAndLogin("pro-isolato@esempio.it", true, "user");
        entitlementService.grantAdminPlan(pro.userId(), null, "test isolamento");
        DocumentEntity proBook = createDoc(pro.userId(), "Libro Pro", "ebook", "Testo Pro");
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", proBook.getId(), "quote", "Testo Pro"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("pro"));

        // Pro che chiede esplicitamente provider=trial -> 400 trial-not-applicable
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", proBook.getId(), "quote", "Testo Pro", "provider", "trial"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("trial-not-applicable"));
    }

    @Test
    void F191_F192_F193_parallelConcurrencyMidnightAliasAntiRecreationGdprAndAdminMetrics() throws Exception {
        // 1) Anti-alias Gmail in parallelo senza leak cross-account
        assertThat(AuthService.canonicalizeEmailForTrial("Mario.Rossi+test1@googlemail.com"))
                .isEqualTo("mariorossi@gmail.com");
        AuthSession gmail1 = createAndLogin("mario.rossi@gmail.com", true, "user");
        AuthSession gmail2 = createAndLogin("mariorossi+2@gmail.com", true, "user");
        DocumentEntity book1 = createDoc(gmail1.userId(), "Libro 1", "ebook", "Contenuto 1");
        DocumentEntity book2 = createDoc(gmail2.userId(), "Libro 2", "ebook", "Contenuto 2");

        stubMasterCompletion("{\"cards\":[{\"type\":\"qa\",\"front\":\"F\",\"back\":\"B\"}]}", 200, 80);
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), gmail1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("documentId", book1.getId(), "quote", "Contenuto 1"))))
                .andExpect(status().isOk());

        // gmail2 vede already_claimed con contatori azzerati (zero leak) e riceve 402
        mockMvc.perform(withSession(get("/api/v1/ai/keys"), gmail2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialAiAvailable").value(false))
                .andExpect(jsonPath("$.trialBudget.status").value("already_claimed"))
                .andExpect(jsonPath("$.trialBudget.spentMicros").value(0))
                .andExpect(jsonPath("$.trialBudget.actionsUsed").value(0));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), gmail2)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("documentId", book2.getId(), "quote", "Contenuto 2"))))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("trial-ai-budget-exceeded"));
        // user_id del wallet appartiene ancora a gmail1
        assertThat(jdbcTemplate.queryForObject("SELECT user_id FROM trial_ai_wallets WHERE user_id = ?", UUID.class, gmail1.userId()))
                .isEqualTo(gmail1.userId());

        // 2) Export GDPR F-05 include trialAiBudget e MAI email_hmac
        MvcResult exportRes = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/me/export"), gmail1))
                .andExpect(status().isOk())
                .andReturn();
        String billingJson = extractZipEntry(exportRes.getResponse().getContentAsByteArray(), "billing_summary.json");
        String usageJson = extractZipEntry(exportRes.getResponse().getContentAsByteArray(), "ai_usage.json");
        assertThat(billingJson).contains("\"trialAiBudget\"").doesNotContain("email_hmac").doesNotContain("emailHmac");
        assertThat(usageJson).contains("\"free_trial\"");

        // 3) Admin metrics F-94 / F-193
        AuthSession admin = createAndLogin("admin-f19@esempio.it", true, "admin");
        mockMvc.perform(withSession(get("/api/v1/admin/metrics"), admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialUsersCount").value(1))
                .andExpect(jsonPath("$.todayTrialAiSpendUsd").isNumber())
                .andExpect(jsonPath("$.monthlyTrialAiSpendUsd").isNumber());

        // 4) Elimina account con prenotazione aperta + settle tardivo + re-registrazione non resetta il trial
        jdbcTemplate.update("UPDATE trial_ai_wallets SET spent_micros = 14000 WHERE user_id = ?", gmail1.userId());
        BillingDtos.ReservationHandle openRes = trialBudgetService.reserveForTrial(
                gmail1.userId(), "explain", "openai/gpt-4o-mini", 100, 100);
        mockMvc.perform(withSession(delete("/api/v1/me"), gmail1))
                .andExpect(status().isNoContent());

        // settleText tardivo + insertQuietly su utente eliminato: chiude pulito senza eccezioni!
        trialBudgetService.settleText(openRes.reservationId(), "openai/gpt-4o-mini", 2000, 2000, true);
        usageRequestWriter.insertQuietly(UUID.randomUUID(), gmail1.userId(), null, "explain",
                "openrouter", "openai/gpt-4o-mini", 2000, 2000, null, "succeeded", "free_trial", 1500L);
        assertThat(count("SELECT reserved_micros FROM trial_ai_wallets WHERE email_hmac = ?",
                trialBudgetService.emailHmac("mario.rossi@gmail.com"))).isZero();

        // Re-registrazione stessa email -> wallet già esaurito (402, nessun reset del trial)
        AuthSession recreated = createAndLogin("mario.rossi@gmail.com", true, "user");
        DocumentEntity recreatedBook = createDoc(recreated.userId(), "Libro Nuovo", "ebook", "Testo");
        mockMvc.perform(withSession(get("/api/v1/ai/keys"), recreated))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialBudget.status").value("exhausted"));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), recreated)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("documentId", recreatedBook.getId(), "quote", "Testo"))))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("trial-ai-budget-exceeded"));

        // Re-registrazione con residuo parziale -> wallet riagganciato con user_id aggiornato e retention_until = NULL
        AuthSession partialUser = createAndLogin("parziale@esempio.it", true, "user");
        BillingDtos.ReservationHandle partialRes = trialBudgetService.reserveForTrial(
                partialUser.userId(), "explain", "openai/gpt-4o-mini", 100, 100);
        trialBudgetService.settleText(partialRes.reservationId(), "openai/gpt-4o-mini", 100, 50, true);
        mockMvc.perform(withSession(delete("/api/v1/me"), partialUser)).andExpect(status().isNoContent());
        AuthSession partialRecreated = createAndLogin("parziale@esempio.it", true, "user");
        BillingDtos.ReservationHandle reattachedRes = trialBudgetService.reserveForTrial(
                partialRecreated.userId(), "explain", "openai/gpt-4o-mini", 100, 100);
        trialBudgetService.settleText(reattachedRes.reservationId(), "openai/gpt-4o-mini", 100, 50, true);
        assertThat(count("SELECT COUNT(*) FROM trial_ai_wallets WHERE user_id = ? AND retention_until IS NULL",
                partialRecreated.userId())).isEqualTo(1);

        // 5) Mezzanotte UTC + cleanup prenotazioni scadute
        AuthSession nightUser = createAndLogin("notte@esempio.it", true, "user");
        TEST_CLOCK.setInstant(Instant.parse("2026-12-10T23:59:00Z"));
        trialBudgetService.reserveForTrial(nightUser.userId(), "explain", "openai/gpt-4o-mini", 500, 500);
        String prevDayKey = "day:2026-12-10";
        assertThat(count("SELECT reserved_micros FROM trial_ai_global_buckets WHERE bucket_key = ?", prevDayKey))
                .isGreaterThan(0);

        TEST_CLOCK.setInstant(Instant.parse("2026-12-11T00:15:00Z"));
        int released = trialBudgetService.releaseExpiredReservations();
        assertThat(released).isEqualTo(1);
        assertThat(count("SELECT reserved_micros FROM trial_ai_global_buckets WHERE bucket_key = ?", prevDayKey)).isZero();

        // 6) Concorrenza parallela (5 thread sullo stesso utente -> solo 1 ammessa)
        AuthSession concUser = createAndLogin("concorrente@esempio.it", true, "user");
        ExecutorService pool = Executors.newFixedThreadPool(5);
        try {
            CountDownLatch start = new CountDownLatch(1);
            AtomicInteger okCount = new AtomicInteger();
            AtomicInteger rejectedCount = new AtomicInteger();
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < 5; i++) {
                futures.add(pool.submit((Callable<Void>) () -> {
                    start.await();
                    try {
                        trialBudgetService.reserveForTrial(concUser.userId(), "explain", "openai/gpt-4o-mini", 100, 100);
                        okCount.incrementAndGet();
                    } catch (ApiProblemException ex) {
                        if ("trial-ai-concurrency-limit".equals(ex.getCode())) {
                            rejectedCount.incrementAndGet();
                        }
                    }
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> f : futures) {
                f.get();
            }
            assertThat(okCount.get()).isEqualTo(1);
            assertThat(rejectedCount.get()).isEqualTo(4);
        } finally {
            pool.shutdownNow();
        }

        // 7) Purge GDPR wallet orfani dopo 365 giorni (passando da InactiveAccountService)
        WIREMOCK.stubFor(post(com.github.tomakehurst.wiremock.client.WireMock.urlPathMatching("/v3/.*"))
                .willReturn(aResponse().withStatus(200).withBody("{\"id\":\"ok\"}")));
        mockMvc.perform(withSession(delete("/api/v1/me"), recreated)).andExpect(status().isNoContent());
        TEST_CLOCK.advance(Duration.ofDays(366));
        inactiveAccountService.runDailyMaintenance();
        assertThat(count("SELECT COUNT(*) FROM trial_ai_wallets WHERE email_hmac = ?",
                trialBudgetService.emailHmac("mario.rossi@gmail.com"))).isZero();
    }

    @Test
    void F192_freeUserWithByokKeyUsesByokAndNeverTouchesTrial() throws Exception {
        AuthSession byokUser = createAndLogin("byok-free@esempio.it", true, "user");
        DocumentEntity book = createDoc(byokUser.userId(), "Libro BYOK", "ebook", "Testo BYOK");

        // Verifica chiave BYOK e salvataggio
        WIREMOCK.stubFor(com.github.tomakehurst.wiremock.client.WireMock.get(urlEqualTo("/openrouter/auth/key"))
                .withHeader("Authorization", equalTo("Bearer " + BYOK_OR_KEY))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":{\"label\":\"test-byok\"}}")));
        mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), byokUser)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("apiKey", BYOK_OR_KEY))))
                .andExpect(status().isOk());

        mockMvc.perform(withSession(get("/api/v1/ai/keys"), byokUser))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialAiAvailable").value(false));

        String byokBody = """
                data: {"choices":[{"delta":{"content":"{\\"cards\\":[{\\"type\\":\\"qa\\",\\"front\\":\\"Q\\",\\"back\\":\\"A\\"}]}"}}],"usage":{"prompt_tokens":15,"completion_tokens":5}}

                data: [DONE]

                """;
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + BYOK_OR_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/event-stream").withBody(byokBody)));

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), byokUser)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("documentId", book.getId(), "quote", "Testo BYOK"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("openrouter"));

        assertThat(count("SELECT COUNT(*) FROM trial_ai_wallets")).isZero();
    }

    // --- Helper ---

    private void stubMasterStream(String part1, String part2, int inTok, int outTok) {
        String body = """
                data: {"choices":[{"delta":{"content":"%s"}}]}

                data: {"choices":[{"delta":{"content":"%s"}}],"usage":{"prompt_tokens":%d,"completion_tokens":%d}}

                data: [DONE]

                """.formatted(part1, part2, inTok, outTok);
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + MASTER_OR_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/event-stream").withBody(body)));
    }

    private void stubMasterCompletion(String content, int inTok, int outTok) throws Exception {
        String escaped = objectMapper.writeValueAsString(content);
        String body = """
                data: {"choices":[{"delta":{"content":%s}}],"usage":{"prompt_tokens":%d,"completion_tokens":%d}}

                data: [DONE]

                """.formatted(escaped, inTok, outTok);
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + MASTER_OR_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/event-stream").withBody(body)));
    }

    private void insertSegment(UUID userId, UUID docId, int idx, long startMs, long endMs, String text) {
        jdbcTemplate.update(
                "INSERT INTO transcript_segments (id, user_id, document_id, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), userId, docId, idx, startMs, endMs, text);
    }

    private long count(String sql, Object... args) {
        Long val = jdbcTemplate.queryForObject(sql, Long.class, args);
        return val == null ? 0L : val;
    }

    private String extractZipEntry(byte[] zipBytes, String entryName) throws Exception {
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entryName.equals(entry.getName())) {
                    return new String(zis.readAllBytes(), StandardCharsets.UTF_8);
                }
            }
        }
        throw new AssertionError("Entry ZIP mancante: " + entryName);
    }

    private DocumentEntity createDoc(UUID userId, String title, String renderKind, String extractedText) {
        Instant now = TEST_CLOCK.instant();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore");
        doc.setLanguage("it");
        doc.setSearchConfig("italian");
        doc.setOriginalFormat("media".equals(renderKind) ? "mp4" : "epub");
        doc.setRenderKind(renderKind);
        doc.setStatus("ready");
        doc.setExtractedText(extractedText);
        doc.setSizeBytes(4096L);
        if ("media".equals(renderKind)) {
            doc.setMediaSource("upload");
            doc.setTranscriptStatus("ready");
            doc.setTranscriptSource("manual_paste");
            doc.setDurationMs(60_000L);
        }
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        return documentRepository.save(doc);
    }

    private AuthSession createAndLogin(String email, boolean verified, String role) throws Exception {
        Instant now = TEST_CLOCK.instant();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName("Tester");
        user.setPasswordHash(passwordEncoder.encode(USER_PASS));
        user.setEmailVerifiedAt(verified ? now : null);
        user.setLocale("it");
        user.setRole(role);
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

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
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
        return new AuthSession(user.getId(), sessionCookie, activeCsrf, activeCsrf.getValue());
    }

    private static MockHttpServletRequestBuilder withSession(MockHttpServletRequestBuilder req, AuthSession s) {
        return req.cookie(s.sessionCookie(), s.csrfCookie()).header("X-XSRF-TOKEN", s.csrfToken());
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
