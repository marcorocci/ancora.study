package study.ancora.ai;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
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
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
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
import study.ancora.annotations.AnnotationDtos;
import study.ancora.annotations.AnnotationService;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class AiByokStreamingAndTranslateIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());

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
        registry.add("ancora.ai.chapter-chunk-words", () -> "250");
    }

    @AfterAll
    static void stopWireMock() {
        WIREMOCK.stop();
    }

    private static final String USER_PASS = "PasswordFase5Sicura!";
    private static final String OR_SECRET_KEY = "sk-or-v1-secretkeyopenrouter4f2a";
    private static final String OA_SECRET_KEY = "sk-proj-secretkeyopenai8b9c";
    private static final String AN_SECRET_KEY = "sk-ant-secretkeyanthropic7d1e";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private AnnotationService annotationService;
    @Autowired
    private OpenRouterAiProvider openRouterProvider;
    @Autowired
    private RateLimitService rateLimitService;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private ObjectMapper objectMapper;

    @BeforeEach
    void resetState() {
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM translation_cache");
        jdbcTemplate.execute("DELETE FROM ai_requests");
        jdbcTemplate.execute("DELETE FROM api_keys");
        jdbcTemplate.execute("DELETE FROM highlights");
        jdbcTemplate.execute("DELETE FROM notes");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F_40_F_41_NF_04_verifiesEncryptsListsModelsAndNeverExposesPlainKeyInDbResponsesOrLogs() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        rootLogger.addAppender(logCapture);

        try {
            AuthSession alice = createAndLogin("alice-f5@esempio.it", "it");

            // Chiave rifiutata dal provider -> 400 invalid-ai-key
            WIREMOCK.stubFor(get(urlEqualTo("/openrouter/auth/key"))
                    .withHeader("Authorization", equalTo("Bearer sk-or-v1-badkey0000"))
                    .willReturn(aResponse().withStatus(401)));

            mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), alice)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("apiKey", "sk-or-v1-badkey0000"))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("invalid-ai-key"));

            // Salva chiavi valide per OpenRouter, OpenAI e Anthropic
            stubAllProviderKeyChecksAndModels();

            String saveOrJson = mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), alice)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("apiKey", OR_SECRET_KEY))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.provider").value("openrouter"))
                    .andExpect(jsonPath("$.last4").value("4f2a"))
                    .andReturn().getResponse().getContentAsString();

            assertThat(saveOrJson).doesNotContain(OR_SECRET_KEY).doesNotContain("secretkeyopenrouter");

            mockMvc.perform(withSession(put("/api/v1/ai/keys/openai"), alice)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("apiKey", OA_SECRET_KEY))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.last4").value("8b9c"));

            mockMvc.perform(withSession(put("/api/v1/ai/keys/anthropic"), alice)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("apiKey", AN_SECRET_KEY))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.last4").value("7d1e"));

            // Verifica DB: key_ciphertext non contiene la chiave in chiaro (NF-04)
            byte[] cipherBytes = jdbcTemplate.queryForObject(
                    "SELECT key_ciphertext FROM api_keys WHERE user_id = ? AND provider = 'openrouter'",
                    byte[].class,
                    alice.userId()
            );
            assertThat(new String(cipherBytes, StandardCharsets.ISO_8859_1)).doesNotContain("secretkeyopenrouter");

            // GET /ai/keys e GET /ai/models?provider=openrouter
            String listJson = mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/keys"), alice))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.defaultProvider").value("openrouter"))
                    .andExpect(jsonPath("$.keys.length()").value(3))
                    .andReturn().getResponse().getContentAsString();
            assertThat(listJson).doesNotContain(OR_SECRET_KEY).doesNotContain(OA_SECRET_KEY).doesNotContain(AN_SECRET_KEY);

            mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/models").param("provider", "openrouter"), alice))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.models[0].id").value("openai/gpt-4o-mini"))
                    .andExpect(jsonPath("$.models[0].vision").value(true));

            // Rimozione chiave predefinita -> passa automaticamente a una chiave residua
            mockMvc.perform(withSession(delete("/api/v1/ai/keys/openrouter"), alice))
                    .andExpect(status().isNoContent());

            mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/keys"), alice))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.keys.length()").value(2))
                    .andExpect(jsonPath("$.defaultProvider").value("openai"));

            for (ILoggingEvent ev : logCapture.list) {
                assertThat(ev.getFormattedMessage())
                        .doesNotContain(OR_SECRET_KEY)
                        .doesNotContain(OA_SECRET_KEY)
                        .doesNotContain(AN_SECRET_KEY)
                        .doesNotContain("badkey0000");
            }
        } finally {
            rootLogger.detachAppender(logCapture);
        }
    }

    @Test
    void F_42_F_44_F_45_F_47_F_49_NF_11_NF_12_streamsExplainCapsContextStopsCleanlySavesNoteAndLogsZeroText() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        rootLogger.addAppender(logCapture);

        try {
            AuthSession marco = createAndLogin("marco-stream@esempio.it", "it");
            DocumentEntity englishBook = createDoc(marco.userId(), "Pride and Prejudice", "en", "Chapter text");

            stubAllProviderKeyChecksAndModels();
            mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("apiKey", OR_SECRET_KEY))))
                    .andExpect(status().isOk());

            String sseBody = """
                    data: {"choices":[{"delta":{"content":"L'autrice presenta "}}]}

                    data: {"choices":[{"delta":{"content":"con ironia la società inglese."}}],"usage":{"prompt_tokens":94,"completion_tokens":18}}

                    data: [DONE]

                    """;
            WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                    .withHeader("Authorization", equalTo("Bearer " + OR_SECRET_KEY))
                    .willReturn(aResponse()
                            .withStatus(200)
                            .withHeader("Content-Type", "text/event-stream")
                            .withBody(sseBody)));

            StringBuilder bigContext = new StringBuilder();
            for (int i = 0; i < 2600; i++) {
                bigContext.append("backgroundWord").append(i).append(' ');
            }
            String secretSelection = "phraseUniqueForExplainTest";
            bigContext.append(secretSelection);

            Map<String, Object> actionPayload = Map.of(
                    "documentId", englishBook.getId(),
                    "action", "explain",
                    "selection", secretSelection,
                    "context", bigContext.toString()
            );

            MvcResult asyncInit = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(actionPayload)))
                    .andExpect(request().asyncStarted())
                    .andReturn();

            String sseOut = mockMvc.perform(asyncDispatch(asyncInit))
                    .andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

            assertThat(sseOut)
                    .contains("event:meta")
                    .contains(secretSelection)
                    .contains("\"responseLanguage\":\"it\"")
                    .contains("L'autrice presenta ")
                    .contains("con ironia la società inglese.")
                    .contains("event:done")
                    .doesNotContain(OR_SECRET_KEY);

            // Verifica che al provider siano arrivate <= 2.000 parole di contesto e istruzione in italiano (F-42, F-49)
            String sentUpstream = WIREMOCK.findAll(postRequestedFor(urlEqualTo("/openrouter/chat/completions")))
                    .getFirst().getBodyAsString();
            assertThat(sentUpstream).contains("italiano");
            assertThat(AiContextTextSplitter.wordCount(sentUpstream)).isLessThan(2150);

            // Verifica interruzione immediata col flag Stop (F-44)
            String multiLineSse = """
                    data: {"choices":[{"delta":{"content":"Primo pezzo "}}]}

                    data: {"choices":[{"delta":{"content":"Secondo pezzo ignorato"}}]}

                    data: [DONE]

                    """;
            WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                    .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/event-stream").withBody(multiLineSse)));

            AtomicBoolean stopFlag = new AtomicBoolean(false);
            List<String> receivedChunks = new ArrayList<>();
            AiProvider.AiStreamResult stoppedRes = openRouterProvider.streamCompletion(
                    OR_SECRET_KEY,
                    new AiProvider.AiPromptSpec("openai/gpt-4o-mini", "sys", "usr", 200, 0.2),
                    chunk -> {
                        receivedChunks.add(chunk);
                        stopFlag.set(true);
                    },
                    stopFlag::get
            );
            assertThat(stoppedRes.stopped()).isTrue();
            assertThat(receivedChunks).containsExactly("Primo pezzo ");

            // Salva la risposta AI come nota ancorata alla selezione (F-45)
            annotationService.createHighlight(marco.userId(), new AnnotationDtos.CreateHighlightRequest(
                    UUID.randomUUID(),
                    englishBook.getId(),
                    "yellow",
                    Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2,/1:0,/1:26)"),
                    secretSelection,
                    "L'autrice presenta con ironia la società inglese.",
                    Instant.now()
            ));
            assertThat(annotationService.listDocumentHighlights(marco.userId(), englishBook.getId(), null))
                    .singleElement()
                    .satisfies(h -> assertThat(h.note()).contains("ironia la società inglese"));

            // Registro d'uso senza testo + inclusione in /me/export ZIP (F-47, F-05, NF-12)
            String usageJson = mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/ai/usage"), marco))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.totalRequests").value(1))
                    .andExpect(jsonPath("$.totalInputTokens").value(94))
                    .andExpect(jsonPath("$.totalOutputTokens").value(18))
                    .andReturn().getResponse().getContentAsString();
            assertThat(usageJson).doesNotContain(secretSelection);

            byte[] zipBytes = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/me/export"), marco))
                    .andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray();
            assertThat(listZipEntries(zipBytes)).contains("ai_usage.json");

            // Nessun testo della selezione né chiave nei log (NF-04, NF-12)
            for (ILoggingEvent ev : logCapture.list) {
                assertThat(ev.getFormattedMessage())
                        .doesNotContain(secretSelection)
                        .doesNotContain(OR_SECRET_KEY);
            }
        } finally {
            rootLogger.detachAppender(logCapture);
        }
    }

    @Test
    void F_43_F_46_F_48_NF_07_handlesMissingKeyLongChapterChunksAnthropicCardsAndRateLimit() throws Exception {
        AuthSession user = createAndLogin("claudia-f5@esempio.it", "it");
        StringBuilder longChapter = new StringBuilder();
        for (int i = 0; i < 620; i++) {
            longChapter.append("concettoCapitolo").append(i).append(' ');
        }
        DocumentEntity book = createDoc(user.userId(), "Fisica Moderna", "it", longChapter.toString());

        // Senza chiave configurata -> 422 ai-key-missing (F-48)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(),
                                "action", "explain",
                                "selection", "energia quantizzata"
                        ))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("ai-key-missing"));

        // Configura chiave Anthropic e testa streaming Anthropic + stima capitolo lungo + suggest cards
        stubAllProviderKeyChecksAndModels();
        mockMvc.perform(withSession(put("/api/v1/ai/keys/anthropic"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("apiKey", AN_SECRET_KEY))))
                .andExpect(status().isOk());

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/estimate"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(),
                                "action", "chapter_summary"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chunked").value(true))
                .andExpect(jsonPath("$.chunkCount").value(3));

        String anthropicSse = """
                data: {"type":"message_start","message":{"usage":{"input_tokens":80}}}

                data: {"type":"content_block_delta","delta":{"text":"{\\"cards\\":[{\\"type\\":\\"qa\\",\\"front\\":\\"Cos'è un quanto?\\",\\"back\\":\\"Unità discreta di energia.\\"}]}"}}

                data: {"type":"message_delta","usage":{"output_tokens":28}}

                data: {"type":"message_stop"}

                """;
        WIREMOCK.stubFor(post(urlEqualTo("/anthropic/messages"))
                .withHeader("x-api-key", equalTo(AN_SECRET_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/event-stream").withBody(anthropicSse)));

        // Riassunto capitolo lungo a pezzi (3 blocchi + 1 sintesi finale = 4 chiamate Anthropic)
        MvcResult chapInit = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(),
                                "action", "chapter_summary"
                        ))))
                .andExpect(request().asyncStarted())
                .andReturn();
        String chapSse = mockMvc.perform(asyncDispatch(chapInit))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(chapSse).contains("\"chunkCount\":3").contains("event:done");

        // Proposta flashcard senza salvataggio automatico (F-46)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/cards/suggest"), user)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", book.getId(),
                                "quote", "L'energia viene scambiata per quanti discreti."
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("anthropic"))
                .andExpect(jsonPath("$.cards[0].front").value("Cos'è un quanto?"));

        // Rate limit Bucket4j 429 oltre 30 richieste/minuto (NF-07)
        WIREMOCK.stubFor(post(urlEqualTo("/lt/translate"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"translatedText\":\"ciao\"}")));
        int lastStatus = 200;
        for (int i = 0; i < 32; i++) {
            lastStatus = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), user)
                            .header("X-Forwarded-For", "198.51.100.77")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("text", "word" + i, "from", "en", "to", "it"))))
                    .andReturn().getResponse().getStatus();
            if (lastStatus == 429) {
                break;
            }
        }
        assertThat(lastStatus).isEqualTo(429);
    }

    @Test
    void F_36_translatesViaLibreTranslateOrSmallAiModelCachesPerUserAndDefinesSingleWords() throws Exception {
        AuthSession alice = createAndLogin("alice-tr@esempio.it", "it");
        AuthSession bob = createAndLogin("bob-tr@esempio.it", "it");
        DocumentEntity enDoc = createDoc(alice.userId(), "English Essay", "en", "serendipity");

        WIREMOCK.stubFor(post(urlEqualTo("/lt/translate"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"translatedText\":\"serendipità\",\"alternatives\":[\"scoperta fortunata e imprevista\"]}")));

        long started = System.nanoTime();
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), alice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", enDoc.getId(),
                                "text", "serendipity"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.translation").value("serendipità"))
                .andExpect(jsonPath("$.definition").value("scoperta fortunata e imprevista"))
                .andExpect(jsonPath("$.engineLabel").value("LibreTranslate"))
                .andExpect(jsonPath("$.cached").value(false));
        long elapsedMs = (System.nanoTime() - started) / 1_000_000L;
        assertThat(elapsedMs).isLessThan(1500L);

        // Seconda selezione identica di Alice -> servita dalla cache senza nuova chiamata HTTP
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), alice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", enDoc.getId(),
                                "text", "serendipity"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cached").value(true))
                .andExpect(jsonPath("$.engineLabel").value("LibreTranslate"));
        WIREMOCK.verify(1, postRequestedFor(urlEqualTo("/lt/translate")));

        // La cache non è mai condivisa con Bob -> Bob effettua la propria chiamata
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), bob)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "text", "serendipity",
                                "from", "en",
                                "to", "it"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cached").value(false));
        WIREMOCK.verify(2, postRequestedFor(urlEqualTo("/lt/translate")));

        // HTTP 400 da LibreTranslate con lingua non supportata -> 422 chiaro, nessuna riga sporca in cache
        WIREMOCK.stubFor(post(urlEqualTo("/lt/translate"))
                .willReturn(aResponse()
                        .withStatus(400)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"error\":\"cnr is not supported\"}")));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), alice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "text", "Crna Gora",
                                "from", "cnr",
                                "to", "it"
                        ))))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("translation-language-unsupported"));
        Integer cnrCached = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM translation_cache WHERE user_id = ? AND source_lang = 'cnr'",
                Integer.class,
                alice.userId()
        );
        assertThat(cnrCached).isZero();

        // Altri HTTP 400 generici di LibreTranslate restano 502 translation-service-unavailable
        WIREMOCK.stubFor(post(urlEqualTo("/lt/translate"))
                .willReturn(aResponse()
                        .withStatus(400)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"error\":\"Invalid request payload\"}")));
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/translate"), alice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "text", "bonjour",
                                "from", "fr",
                                "to", "it"
                        ))))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("translation-service-unavailable"));
    }

    static Stream<Arguments> crossUserEndpoints() {
        return Stream.of(
                Arguments.of("/api/v1/ai/estimate", "doc"),
                Arguments.of("/api/v1/ai/actions", "doc"),
                Arguments.of("/api/v1/ai/cards/suggest", "doc"),
                Arguments.of("/api/v1/ai/cards/suggest", "highlight"),
                Arguments.of("/api/v1/translate", "doc")
        );
    }

    @ParameterizedTest
    @MethodSource("crossUserEndpoints")
    void multiUserIsolationReturns404OnForeignResources(String endpoint, String mode) throws Exception {
        AuthSession owner = createAndLogin("owner-iso@esempio.it", "it");
        AuthSession intruder = createAndLogin("intruder-iso@esempio.it", "it");
        DocumentEntity ownerDoc = createDoc(owner.userId(), "Libro Privato", "it", "Testo privato");
        DocumentEntity intruderDoc = createDoc(intruder.userId(), "Libro Intruso", "it", "Testo intruso");

        AnnotationDtos.HighlightResponse ownerHighlight = annotationService.createHighlight(
                owner.userId(),
                new AnnotationDtos.CreateHighlightRequest(
                        UUID.randomUUID(), ownerDoc.getId(), "yellow",
                        Map.of("kind", "pdf", "page", 1), "Segreto", null, Instant.now()
                )
        );

        stubAllProviderKeyChecksAndModels();
        mockMvc.perform(withSession(put("/api/v1/ai/keys/openai"), intruder)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("apiKey", OA_SECRET_KEY))))
                .andExpect(status().isOk());

        Map<String, Object> body = switch (endpoint) {
            case "/api/v1/ai/estimate" -> Map.of("documentId", ownerDoc.getId(), "action", "chapter_summary");
            case "/api/v1/ai/actions" -> Map.of("documentId", ownerDoc.getId(), "action", "explain", "selection", "x");
            case "/api/v1/translate" -> Map.of("documentId", ownerDoc.getId(), "text", "hello");
            default -> "highlight".equals(mode)
                    ? Map.of("documentId", intruderDoc.getId(), "highlightId", ownerHighlight.id(), "quote", "x")
                    : Map.of("documentId", ownerDoc.getId(), "quote", "x");
        };

        mockMvc.perform(withSession(MockMvcRequestBuilders.post(endpoint), intruder)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(body)))
                .andExpect(status().isNotFound());
    }

    private static void stubAllProviderKeyChecksAndModels() {
        WIREMOCK.stubFor(get(urlEqualTo("/openrouter/auth/key"))
                .withHeader("Authorization", equalTo("Bearer " + OR_SECRET_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":{\"label\":\"ancora\"}}")));
        WIREMOCK.stubFor(get(urlEqualTo("/openrouter/models"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":[{\"id\":\"openai/gpt-4o-mini\",\"name\":\"GPT-4o mini\",\"pricing\":{\"prompt\":\"0.00000015\",\"completion\":\"0.00000060\"},\"architecture\":{\"input_modalities\":[\"text\",\"image\"]}}]}")));
        WIREMOCK.stubFor(get(urlEqualTo("/openai/models"))
                .withHeader("Authorization", equalTo("Bearer " + OA_SECRET_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":[{\"id\":\"gpt-4o-mini\"}]}")));
        WIREMOCK.stubFor(get(urlEqualTo("/anthropic/models"))
                .withHeader("x-api-key", equalTo(AN_SECRET_KEY))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":[{\"id\":\"claude-3-5-haiku-latest\",\"display_name\":\"Claude 3.5 Haiku\"}]}")));
    }

    private AuthSession createAndLogin(String email, String locale) throws Exception {
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName("Tester");
        user.setPasswordHash(passwordEncoder.encode(USER_PASS));
        user.setEmailVerifiedAt(now);
        user.setLocale(locale);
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
        settings.setTranslateTo(locale);
        settings.setUpdatedAt(now);
        settingsRepository.save(settings);

        MvcResult csrfRes = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/csrf"))
                .andExpect(status().isOk()).andReturn();
        Cookie csrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(csrfCookie).isNotNull();
        String csrfToken = csrfCookie.getValue();

        MvcResult loginRes = mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/auth/login")
                        .cookie(csrfCookie)
                        .header("X-XSRF-TOKEN", csrfToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("email", email, "password", USER_PASS))))
                .andExpect(status().isOk()).andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        Cookie updatedCsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie activeCsrf = updatedCsrf != null ? updatedCsrf : csrfCookie;
        return new AuthSession(user.getId(), sessionCookie, activeCsrf, activeCsrf.getValue());
    }

    private DocumentEntity createDoc(UUID userId, String title, String lang, String extractedText) {
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore");
        doc.setLanguage(lang);
        doc.setSearchConfig("it".equals(lang) ? "italian" : "english");
        doc.setOriginalFormat("epub");
        doc.setRenderKind("ebook");
        doc.setStatus("ready");
        doc.setExtractedText(extractedText);
        doc.setSizeBytes(4096L);
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        return documentRepository.save(doc);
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

    private record AuthSession(UUID userId, Cookie sessionCookie, Cookie csrfCookie, String csrfToken) {
    }
}
