package study.ancora.billing;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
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
 * Fase 15 — Portafoglio AI incluso nel Pro e piena coesistenza con BYOK (docs/pro.md §7.1.3):
 * Tutor SSE, Studio AI, Capitoli AI e Traduzione con chiave master server, prenotazioni atomiche chiuse,
 * whitelist modelli, limite di concorrenza, budget esaurito con fallback BYOK, modalità byok e F-48 invariato.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class ProAiBudgetAndCoexistenceIntegrationTest {

    private static final String MASTER_OR_KEY = "sk-or-v1-mastersecretserverkey0000aaaa";
    private static final String MASTER_OA_KEY = "sk-proj-mastersecretopenaikey1111bbbb";
    private static final String BYOK_OR_KEY = "sk-or-v1-personalbyokkey2222cccc";
    private static final String USER_PASS = "PasswordFase15ProAi!";

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());
    static final MutableClock TEST_CLOCK = new MutableClock(Instant.parse("2026-11-26T09:00:00Z"));

    static {
        WIREMOCK.start();
    }

    @DynamicPropertySource
    static void registerMockUrls(DynamicPropertyRegistry registry) {
        String base = "http://127.0.0.1:" + WIREMOCK.port();
        registry.add("ancora.ai.openrouter-base-url", () -> base + "/openrouter");
        registry.add("ancora.ai.openai-base-url", () -> base + "/openai");
        registry.add("ancora.ai.anthropic-base-url", () -> base + "/anthropic");
        registry.add("ancora.ai.libretranslate-base-url", () -> base + "/lt");
        registry.add("ancora.billing.pro-ai.openrouter-api-key", () -> MASTER_OR_KEY);
        registry.add("ancora.billing.pro-ai.openai-api-key", () -> MASTER_OA_KEY);
        registry.add("ancora.billing.pro-ai.max-concurrent-requests-per-user", () -> "2");
        registry.add("ancora.ratelimit.ai-capacity", () -> "200");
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
    private ProAiBudgetService budgetService;

    @BeforeEach
    void resetState() {
        TEST_CLOCK.setInstant(Instant.parse("2026-11-26T09:00:00Z"));
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM translation_cache");
        jdbcTemplate.execute("DELETE FROM ai_requests");
        jdbcTemplate.execute("DELETE FROM study_artifacts");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void proUserWithoutAnyByokKeyUsesIncludedCreditsForTutorStudioChaptersAndTranslation() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        rootLogger.addAppender(logCapture);
        try {
            AuthSession pro = createAndLogin("pro-no-key@esempio.it");
            entitlementService.grantAdminPlan(pro.userId(), null, "Pro AI test");
            DocumentEntity book = createDoc(pro.userId(), "Analisi Matematica", "ebook", "Testo del capitolo sui limiti");

            mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/keys"), pro))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.keys.length()").value(0))
                    .andExpect(jsonPath("$.proIncludedAvailable").value(true))
                    .andExpect(jsonPath("$.proTranscriptionAvailable").value(true))
                    .andExpect(jsonPath("$.aiBillingMode").value("auto"))
                    .andExpect(jsonPath("$.proDefaultModel").value("google/gemini-2.5-flash-lite"))
                    .andExpect(jsonPath("$.proModels.length()").value(5))
                    .andExpect(jsonPath("$.proModels[0].vision").value(true))
                    .andExpect(jsonPath("$.proBudget.active").value(true))
                    .andExpect(jsonPath("$.proBudget.budgetMicros").value(2_500_000));

            mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/models"), pro))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.provider").value("pro"))
                    .andExpect(jsonPath("$.models[0].id").value("google/gemini-2.5-flash-lite"))
                    .andExpect(jsonPath("$.models[0].vision").value(true));

            String secretSelection = "frasePrivataDelLibroDaNonLoggare";
            stubMasterStream("Il limite descrive ", "il comportamento della funzione.", 120, 40);
            MvcResult asyncInit = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", book.getId(),
                                    "action", "explain",
                                    "selection", secretSelection
                            ))))
                    .andExpect(request().asyncStarted())
                    .andReturn();
            String sse = mockMvc.perform(asyncDispatch(asyncInit))
                    .andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
            assertThat(sse)
                    .contains("\"provider\":\"pro\"")
                    .contains("\"billingSource\":\"pro_included\"")
                    .contains("il comportamento della funzione.")
                    .contains("event:done")
                    .doesNotContain(MASTER_OR_KEY);

            // Studio AI (summary + flashcards) con crediti inclusi
            stubMasterCompletion("{\"title\":\"Limiti\",\"sections\":[{\"heading\":\"Definizione\",\"bullets\":[{\"text\":\"Il limite [p. 3]\",\"citation\":\"[p. 3]\"}]}]}", 300, 120);
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/documents/" + book.getId() + "/studio/generate"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "kind", "summary",
                                    "rangeMode", "range",
                                    "rangeLabel", "Pag. 3–4",
                                    "rangeStart", 3,
                                    "rangeEnd", 4,
                                    "rangeText", "[p. 3] Il limite di una funzione descrive il suo comportamento."
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.kind").value("summary"));

            stubMasterCompletion("{\"cards\":[{\"type\":\"qa\",\"front\":\"Cos'è un limite?\",\"back\":\"Il valore a cui tende la funzione.\",\"citation\":\"[p. 3]\"}]}", 200, 80);
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/documents/" + book.getId() + "/studio/generate"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "kind", "flashcards",
                                    "rangeMode", "page",
                                    "rangeLabel", "Pag. 3",
                                    "rangeStart", 3,
                                    "rangeEnd", 3,
                                    "rangeText", "[p. 3] Il limite di una funzione descrive il suo comportamento."
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.proposedCards.length()").value(1));

            // Capitoli AI su una trascrizione pronta
            DocumentEntity lecture = createDoc(pro.userId(), "Lezione registrata", "media", null);
            insertSegment(pro.userId(), lecture.getId(), 0, 0, 30_000, "Introduzione ai limiti");
            insertSegment(pro.userId(), lecture.getId(), 1, 30_000, 60_000, "Teorema del confronto");
            stubMasterCompletion("{\"chapters\":[{\"startMs\":0,\"title\":\"Introduzione\",\"summary\":\"Basi\"},{\"startMs\":30000,\"title\":\"Confronto\",\"summary\":\"Teorema\"}]}", 150, 60);
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/media/" + lecture.getId() + "/chapters/suggest"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.chapters.length()").value(2));

            // Traduzione rapida con crediti Pro (nessuna chiave BYOK, nessun LibreTranslate) -> badge AI Pro
            stubMasterCompletion("{\"translation\":\"limit\",\"definition\":\"valore di tendenza\"}", 40, 12);
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("text", "limite", "from", "it", "to", "en"))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.translation").value("limit"))
                    .andExpect(jsonPath("$.engine").value("pro"))
                    .andExpect(jsonPath("$.engineLabel").value("AI Pro"))
                    .andExpect(jsonPath("$.cached").value(false));

            // Secondo hit dalla cache conserva engine = pro e badge AI Pro senza nuova chiamata AI
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("text", "limite", "from", "it", "to", "en"))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.engine").value("pro"))
                    .andExpect(jsonPath("$.engineLabel").value("AI Pro"))
                    .andExpect(jsonPath("$.cached").value(true));

            // Trascrizione: dryRun segnala crediti Pro e minuti residui anche senza chiave OpenAI personale
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/media/" + lecture.getId() + "/transcribe")
                            .param("dryRun", "true"), pro))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.hasOpenAiKey").value(false))
                    .andExpect(jsonPath("$.canUseProCredits").value(true))
                    .andExpect(jsonPath("$.billingSource").value("pro_included"))
                    .andExpect(jsonPath("$.proMinutesRemaining").value(180));

            // Tutte le richieste: billing_source pro_included, costo > 0, prenotazioni chiuse, nessuna riserva residua
            List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                    "SELECT action, billing_source, estimated_cost_micros, status FROM ai_requests WHERE user_id = ?",
                    pro.userId());
            assertThat(rows).hasSize(5);
            assertThat(rows).allSatisfy(r -> {
                assertThat(r.get("billing_source")).isEqualTo("pro_included");
                assertThat(((Number) r.get("estimated_cost_micros")).longValue()).isPositive();
                assertThat(r.get("status")).isEqualTo("succeeded");
            });
            assertThat(count("SELECT COUNT(*) FROM pro_ai_reservations WHERE user_id = ? AND status = 'open'", pro.userId())).isZero();
            assertThat(count("SELECT COUNT(*) FROM pro_ai_reservations WHERE user_id = ? AND status = 'settled' AND settled_at IS NOT NULL",
                    pro.userId())).isEqualTo(5);
            Map<String, Object> cycle = jdbcTemplate.queryForMap(
                    "SELECT spent_micros, reserved_micros FROM pro_ai_credit_cycles WHERE user_id = ?", pro.userId());
            assertThat(((Number) cycle.get("reserved_micros")).longValue()).isZero();
            long spent = ((Number) cycle.get("spent_micros")).longValue();
            long recorded = count("SELECT COALESCE(SUM(estimated_cost_micros),0) FROM ai_requests WHERE user_id = ?", pro.userId());
            assertThat(spent).isEqualTo(recorded).isPositive();

            // Tutte le chiamate a OpenRouter hanno usato la chiave master server, mai una chiave utente
            WIREMOCK.verify(5, postRequestedFor(urlEqualTo("/openrouter/chat/completions"))
                    .withHeader("Authorization", equalTo("Bearer " + MASTER_OR_KEY)));

            // NF-12: né chiavi master né testi utente nei log
            for (ILoggingEvent ev : logCapture.list) {
                assertThat(ev.getFormattedMessage())
                        .doesNotContain(MASTER_OR_KEY)
                        .doesNotContain(MASTER_OA_KEY)
                        .doesNotContain(secretSelection);
            }
        } finally {
            rootLogger.detachAppender(logCapture);
        }
    }

    @Test
    void whitelistConcurrencyBudgetExhaustionFallbackAndByokModeCoexistence() throws Exception {
        AuthSession pro = createAndLogin("pro-limits@esempio.it");
        entitlementService.grantAdminPlan(pro.userId(), null, "limits");
        DocumentEntity book = createDoc(pro.userId(), "Fisica", "ebook", "Testo");

        // Modello fuori whitelist sui crediti Pro → 400
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "energia",
                                "provider", "pro", "model", "openai/o1-pro"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("pro-model-not-allowed"));

        // Concorrenza: con 2 richieste incluse in volo la 3ª viene rifiutata (429)
        BillingDtos.ReservationHandle first = budgetService.reserveForText(pro.userId(), "explain", "openai/gpt-4o-mini", 100, 100);
        BillingDtos.ReservationHandle second = budgetService.reserveForText(pro.userId(), "explain", "openai/gpt-4o-mini", 100, 100);
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "energia"))))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("pro-ai-concurrency-limit"));
        budgetService.settleText(first.reservationId(), null, 0, 0, false);
        budgetService.settleText(second.reservationId(), null, 0, 0, false);

        // Budget mensile esaurito senza BYOK → 402 con data di rinnovo
        jdbcTemplate.update("UPDATE pro_ai_credit_cycles SET spent_micros = budget_micros WHERE user_id = ?", pro.userId());
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(), "action", "explain", "selection", "energia"))))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("pro-ai-budget-exceeded"))
                .andExpect(jsonPath("$.periodEnd").exists());

        // Con una chiave BYOK in modalità auto → fallback automatico sulla chiave personale
        WIREMOCK.stubFor(get(urlEqualTo("/openrouter/auth/key"))
                .withHeader("Authorization", equalTo("Bearer " + BYOK_OR_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json").withBody("{\"data\":{}}")));
        mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("apiKey", BYOK_OR_KEY))))
                .andExpect(status().isOk());
        stubByokStream();
        suggestCards(pro, book.getId(), Map.of())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("openrouter"));
        assertThat(count("SELECT COUNT(*) FROM ai_requests WHERE user_id = ? AND billing_source = 'byok'", pro.userId()))
                .isEqualTo(1);

        // Modello fuori whitelist con chiave BYOK personale → consentito
        suggestCards(pro, book.getId(), Map.of("provider", "openrouter", "model", "openai/o1-pro"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.model").value("openai/o1-pro"));

        // Modalità byok su utente Pro: non tocca il portafoglio
        jdbcTemplate.update("UPDATE pro_ai_credit_cycles SET spent_micros = 0 WHERE user_id = ?", pro.userId());
        mockMvc.perform(withSession(put("/api/v1/settings"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiBillingMode\":\"byok\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aiBillingMode").value("byok"));
        suggestCards(pro, book.getId(), Map.of()).andExpect(status().isOk());
        assertThat(count("SELECT spent_micros FROM pro_ai_credit_cycles WHERE user_id = ?", pro.userId())).isZero();
        assertThat(count("SELECT COUNT(*) FROM ai_requests WHERE user_id = ? AND billing_source = 'pro_included'", pro.userId())).isZero();
        WIREMOCK.verify(0, postRequestedFor(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + MASTER_OR_KEY)));

        // Impostazioni non valide rifiutate
        mockMvc.perform(withSession(put("/api/v1/settings"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiBillingMode\":\"unlimited\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-ai-billing-mode"));
        mockMvc.perform(withSession(put("/api/v1/settings"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"proDefaultModel\":\"openai/o1-pro\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("pro-model-not-allowed"));
        mockMvc.perform(withSession(put("/api/v1/settings"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiBillingMode\":\"pro_included\",\"proDefaultModel\":\"google/gemini-3.1-flash-lite\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.proDefaultModel").value("google/gemini-3.1-flash-lite"));

        // Utente Free senza chiave: F-48 invariato
        AuthSession free = createAndLogin("free-no-key@esempio.it");
        DocumentEntity freeBook = createDoc(free.userId(), "Libro Free", "ebook", "Testo");
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), free)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", freeBook.getId(), "action", "explain", "selection", "energia"))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("ai-key-missing"));
        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/keys"), free))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.proIncludedAvailable").value(false))
                .andExpect(jsonPath("$.proBudget.active").value(false));
    }

    @Test
    void sseStreamsCommitSecurityHeadersOnRequestThreadWithoutConcurrentHeaderWrites() throws Exception {
        AuthSession pro = createAndLogin("pro-sse-headers@esempio.it");
        entitlementService.grantAdminPlan(pro.userId(), null, "sse headers");
        DocumentEntity book = createDoc(pro.userId(), "Termodinamica", "ebook", "Testo");
        stubMasterStream("Primo ", "secondo.", 30, 8);

        // Ripetuto per esporre la race tra HeaderWriterFilter (thread richiesta) e il thread SSE
        for (int i = 0; i < 30; i++) {
            MvcResult init = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), pro)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", book.getId(), "action", "explain", "selection", "entropia " + i))))
                    .andExpect(request().asyncStarted())
                    .andReturn();
            assertThat(init.getResponse().getContentType()).startsWith(MediaType.TEXT_EVENT_STREAM_VALUE);
            assertThat(init.getResponse().getHeader("Content-Security-Policy")).contains("default-src 'self'");
            assertThat(init.getResponse().getHeader("X-Content-Type-Options")).isEqualTo("nosniff");
            assertThat(init.getResponse().getHeader("Cache-Control")).isEqualTo("no-cache, no-transform");
            assertThat(init.getResponse().getHeaders("Cache-Control")).hasSize(1);

            String sse = mockMvc.perform(asyncDispatch(init))
                    .andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
            assertThat(sse).contains("event:meta").contains("secondo.").contains("event:done");
        }
        assertThat(count("SELECT COUNT(*) FROM ai_requests WHERE user_id = ?", pro.userId())).isEqualTo(30);
        assertThat(count("SELECT COUNT(*) FROM pro_ai_reservations WHERE user_id = ? AND status = 'open'", pro.userId())).isZero();
    }

    @Test
    void transcriptionReservationsBudgetAndOrphanCleanup() {
        UUID userId = createUserOnly("pro-cleanup@esempio.it");
        entitlementService.grantAdminPlan(userId, null, "cleanup");

        // Trascrizione: secondi prenotati e poi addebitati sul limite mensile
        BillingDtos.ReservationHandle audio = budgetService.reserveForTranscription(userId, null, 600);
        assertThat(budgetService.getSnapshot(userId).reservedMicros()).isPositive();
        long audioCost = budgetService.settleTranscription(audio.reservationId(), 600, true);
        assertThat(audioCost).isEqualTo(budgetService.computeAudioCostMicros(600)).isPositive();
        assertThat(budgetService.getSnapshot(userId).transcribeMinutesUsed()).isEqualTo(10);
        assertThat(budgetService.settleTranscription(audio.reservationId(), 600, true)).isZero();

        // Limite minuti superato → 402
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> budgetService.reserveForTranscription(userId, null, 180 * 60))
                .isInstanceOfSatisfying(study.ancora.common.error.ApiProblemException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("pro-ai-budget-exceeded"));

        // Prenotazione orfana (> TTL) rilasciata dal job di pulizia; un settle tardivo addebita comunque il costo reale
        BillingDtos.ReservationHandle orphan = budgetService.reserveForText(userId, "ask", "openai/gpt-4o", 1000, 1000);
        TEST_CLOCK.advance(Duration.ofMinutes(11));
        assertThat(budgetService.releaseExpiredReservations()).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM pro_ai_reservations WHERE id = ?", String.class,
                orphan.reservationId())).isEqualTo("expired");
        assertThat(budgetService.getSnapshot(userId).reservedMicros()).isZero();
        long before = budgetService.getSnapshot(userId).spentMicros();
        long lateCost = budgetService.settleText(orphan.reservationId(), "openai/gpt-4o", 500, 200, true);
        assertThat(lateCost).isEqualTo(500L * 25 / 10 + 200L * 10);
        assertThat(budgetService.getSnapshot(userId).spentMicros()).isEqualTo(before + lateCost);

        // Utente non Pro: nessuna prenotazione possibile
        UUID freeUser = createUserOnly("free-reserve@esempio.it");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> budgetService.reserveForText(freeUser, "ask", "openai/gpt-4o-mini", 10, 10))
                .isInstanceOfSatisfying(study.ancora.common.error.ApiProblemException.class,
                        ex -> assertThat(ex.getCode()).isEqualTo("pro-plan-required"));

        // Nuovo ciclo dopo 30 giorni: budget di nuovo pieno
        TEST_CLOCK.advance(Duration.ofDays(31));
        assertThat(budgetService.getSnapshot(userId).spentMicros()).isZero();
        assertThat(budgetService.getSnapshot(userId).remainingMicros()).isEqualTo(2_500_000L);
        Timestamp periodEnd = Timestamp.from(budgetService.getSnapshot(userId).periodEnd());
        assertThat(periodEnd.toInstant()).isAfter(TEST_CLOCK.instant());
    }

    @Test
    void F_174_proAiFeynmanValidatesBeforeReservationAndKeepsLedgerAlignedOnSuccessAndFailure() throws Exception {
        AuthSession pro = createAndLogin("pro-feynman@esempio.it");
        entitlementService.grantAdminPlan(pro.userId(), null, "feynman-test");
        DocumentEntity doc = createDoc(
                pro.userId(),
                "Fisica Generale",
                "ebook",
                "In un sistema isolato l'energia meccanica totale si conserva."
        );

        // 1. Validazione fallita (< 10 char) -> 400 senza alcuna prenotazione Pro né consumo (B4, CLAUDE.md:36)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/documents/" + doc.getId() + "/studio/generate"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "feynman",
                                "rangeMode", "page",
                                "rangeLabel", "§ 1",
                                "rangeText", "[§ 1] L'energia si conserva.",
                                "options", Map.of("studentExplanation", "troppo")
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("feynman-explanation-too-short"));

        assertThat(count("SELECT COUNT(*) FROM pro_ai_reservations WHERE user_id = ?", pro.userId())).isZero();
        assertThat(budgetService.getSnapshot(pro.userId()).reservedMicros()).isZero();
        assertThat(budgetService.getSnapshot(pro.userId()).spentMicros()).isZero();

        // 2. Errore 502 dal provider -> prenotazione rilasciata a costo 0 e ledger pulito
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + MASTER_OR_KEY))
                .willReturn(aResponse().withStatus(502).withBody("bad gateway")));

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/documents/" + doc.getId() + "/studio/generate"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "feynman",
                                "rangeMode", "page",
                                "rangeLabel", "§ 1",
                                "rangeText", "[§ 1] L'energia si conserva in un sistema isolato.",
                                "options", Map.of("studentExplanation", "In un sistema isolato la somma di energia cinetica e potenziale resta costante.")
                        ))))
                .andExpect(status().isBadGateway());

        assertThat(budgetService.getSnapshot(pro.userId()).reservedMicros()).isZero();
        assertThat(budgetService.getSnapshot(pro.userId()).spentMicros()).isZero();

        // 3. Successo Pro studio_feynman -> artefatto salvato e spent_micros == SUM(ai_requests.estimated_cost_micros)
        String feynmanOk = """
                {
                  "title": "Verifica Feynman · Conservazione energia",
                  "overview": "Spiegazione corretta e sintetica.",
                  "accuratePoints": [
                    { "concept": "Sistema isolato", "detail": "Energia meccanica costante.", "citation": "[§ 1]" }
                  ],
                  "imprecisions": [],
                  "omissions": [],
                  "gapCards": []
                }
                """;
        stubMasterCompletion(feynmanOk, 300, 150);

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/documents/" + doc.getId() + "/studio/generate"), pro)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "feynman",
                                "rangeMode", "page",
                                "rangeLabel", "§ 1",
                                "rangeText", "[§ 1] L'energia si conserva in un sistema isolato.",
                                "options", Map.of("studentExplanation", "In un sistema isolato la somma di energia cinetica e potenziale resta costante.")
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.kind").value("feynman"))
                .andExpect(jsonPath("$.artifact.kind").value("feynman"));

        long spent = budgetService.getSnapshot(pro.userId()).spentMicros();
        long sumLogged = count(
                "SELECT COALESCE(SUM(estimated_cost_micros), 0) FROM ai_requests WHERE user_id = ? AND billing_source = 'pro_included'",
                pro.userId()
        );
        assertThat(budgetService.getSnapshot(pro.userId()).reservedMicros()).isZero();
        assertThat(spent).isPositive().isEqualTo(sumLogged);
    }

    // =========================================================================
    // Helper
    // =========================================================================

    private org.springframework.test.web.servlet.ResultActions suggestCards(
            AuthSession s,
            UUID documentId,
            Map<String, Object> overrides
    ) throws Exception {
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("documentId", documentId);
        payload.put("quote", "L'energia si conserva in un sistema isolato.");
        payload.putAll(overrides);
        return mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), s)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(payload)));
    }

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

    private void stubByokStream() {
        String body = """
                data: {"choices":[{"delta":{"content":"{\\"cards\\":[{\\"type\\":\\"qa\\",\\"front\\":\\"Cosa si conserva?\\",\\"back\\":\\"L'energia\\"}]}"}}],"usage":{"prompt_tokens":20,"completion_tokens":5}}

                data: [DONE]

                """;
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + BYOK_OR_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/event-stream").withBody(body)));
    }

    private void insertSegment(UUID userId, UUID docId, int idx, long startMs, long endMs, String text) {
        jdbcTemplate.update(
                "INSERT INTO transcript_segments (id, user_id, document_id, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), userId, docId, idx, startMs, endMs, text);
    }

    private long count(String sql, Object... args) {
        Long value = jdbcTemplate.queryForObject(sql, Long.class, args);
        return value == null ? 0L : value;
    }

    private DocumentEntity createDoc(UUID userId, String title, String renderKind, String extractedText) {
        Instant now = Instant.now();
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

    private UUID createUserOnly(String email) {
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
        return user.getId();
    }

    private AuthSession createAndLogin(String email) throws Exception {
        UUID userId = createUserOnly(email);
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
