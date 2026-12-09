package study.ancora.projects;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class MultiSourceProjectsIntegrationTest {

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
    }

    @AfterAll
    static void stopWireMock() {
        WIREMOCK.stop();
    }

    private static final String USER_PASS = "PasswordFase10Sicura!";
    private static final String OR_SECRET_KEY = "sk-or-v1-secretkeyproj10x9";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private DocumentRepository documentRepository;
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
        jdbcTemplate.execute("DELETE FROM study_projects");
        jdbcTemplate.execute("DELETE FROM document_chunks");
        jdbcTemplate.execute("DELETE FROM study_artifacts");
        jdbcTemplate.execute("DELETE FROM ai_requests");
        jdbcTemplate.execute("DELETE FROM api_keys");
        jdbcTemplate.execute("DELETE FROM cards");
        jdbcTemplate.execute("DELETE FROM highlights");
        jdbcTemplate.execute("DELETE FROM notes");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F_110_F_111_F_113_projectLifecycleCrossUserIsolationNotebookMarkdownAndSafeDelete() throws Exception {
        AuthSession marco = createAndLogin("marco-f10@esempio.it", "it");
        AuthSession lucia = createAndLogin("lucia-f10@esempio.it", "it");

        DocumentEntity cormen = createDoc(
                marco.userId(),
                "Introduction to Algorithms",
                "en",
                "pdf",
                "[p. 161] Max-Heapify maintains the max-heap property in O(lg n). [p. 164] Build-Max-Heap runs in linear time O(n)."
        );
        DocumentEntity slides = createDoc(
                marco.userId(),
                "Slide Lezione 04 - Heap",
                "it",
                "pdf",
                "[p. 8] Invariante del ciclo di Build-Max-Heap. [p. 12] Dimostrazione della complessità lineare tramite serie geometrica."
        );
        DocumentEntity luciaBook = createDoc(
                lucia.userId(),
                "Libro Privato Lucia",
                "it",
                "pdf",
                "[p. 1] Contenuto riservato di Lucia."
        );

        // Marco non può collegare un libro di Lucia a un proprio progetto -> 404
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Tentativo non valido",
                                "documentIds", List.of(cormen.getId(), luciaBook.getId())
                        ))))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("document-not-found"));

        // Creazione progetto valido con 2 sorgenti
        MvcResult createRes = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Esame Algoritmi",
                                "description", "Manuale + slide del corso",
                                "color", "amber",
                                "documentIds", List.of(cormen.getId(), slides.getId())
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("Esame Algoritmi"))
                .andExpect(jsonPath("$.sourceCount").value(2))
                .andExpect(jsonPath("$.aiEnabledCount").value(2))
                .andExpect(jsonPath("$.lastActiveDocumentId").value(cormen.getId().toString()))
                .andReturn();

        UUID projectId = UUID.fromString(objectMapper.readTree(createRes.getResponse().getContentAsString())
                .path("id").asText());

        // Isolamento multi-utente: Lucia riceve 404 su ogni rotta del progetto di Marco
        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/projects/" + projectId), lucia))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("project-not-found"));
        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/projects/" + projectId + "/notebook"), lucia))
                .andExpect(status().isNotFound());
        mockMvc.perform(withSession(delete("/api/v1/projects/" + projectId), lucia))
                .andExpect(status().isNotFound());

        // Cambio sorgente attiva al centro -> Slide 04
        mockMvc.perform(withSession(
                        patch("/api/v1/projects/" + projectId + "/sources/" + slides.getId()), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("markActive", true))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.lastActiveDocumentId").value(slides.getId().toString()));

        // Sottolineatura su Cormen + sottolineatura su Slide 04 + nota libro + nota generale di progetto
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/highlights"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", cormen.getId(),
                                "color", "yellow",
                                "locator", Map.of("kind", "pdf", "page", 164),
                                "quote", "Build-Max-Heap runs in linear time O(n).",
                                "note", "Risultato fondamentale"
                        ))))
                .andExpect(status().isCreated());

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/highlights"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", slides.getId(),
                                "color", "blue",
                                "locator", Map.of("kind", "pdf", "page", 12),
                                "quote", "Dimostrazione tramite serie geometrica",
                                "note", "Confrontare con Cormen p. 164"
                        ))))
                .andExpect(status().isCreated());

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/notes"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", cormen.getId(),
                                "body", "[p. 164] Ricordare il limite stretto O(n)."
                        ))))
                .andExpect(status().isCreated());

        MvcResult projNoteRes = mockMvc.perform(withSession(
                        MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/notes"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "body", "Sintesi progetto: collegare invariante delle slide con il teorema del manuale."
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.projectId").value(projectId.toString()))
                .andReturn();
        UUID projNoteId = UUID.fromString(objectMapper.readTree(projNoteRes.getResponse().getContentAsString())
                .path("id").asText());

        // Modifica inline della nota di progetto tramite PATCH /api/v1/notes/{id}
        mockMvc.perform(withSession(patch("/api/v1/notes/" + projNoteId), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "body", "Sintesi aggiornata: Build-Max-Heap O(n) + HeapSort O(n lg n)."
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("Sintesi aggiornata: Build-Max-Heap O(n) + HeapSort O(n lg n)."));

        // Verifica che /api/v1/sync restituisca solo note ancorate a un documento (documentId != null)
        MvcResult syncRes = mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/sync"), marco))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode syncNotes = objectMapper.readTree(syncRes.getResponse().getContentAsString()).path("notes");
        assertThat(syncNotes).hasSize(1);
        assertThat(syncNotes.get(0).path("documentId").asText()).isEqualTo(cormen.getId().toString());

        // Quaderno unificato del progetto contiene 2 sottolineature (Cormen + Slide) e 2 note (libro + progetto)
        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/projects/" + projectId + "/notebook"), marco))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.highlights.length()").value(2))
                .andExpect(jsonPath("$.notes.length()").value(2));

        // Esportazione Markdown unificata del progetto
        MvcResult mdRes = mockMvc.perform(withSession(
                        MockMvcRequestBuilders.get("/api/v1/projects/" + projectId + "/export.md"), marco))
                .andExpect(status().isOk())
                .andReturn();
        String md = mdRes.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(md)
                .contains("# Progetto: Esame Algoritmi")
                .contains("Sintesi aggiornata: Build-Max-Heap O(n)")
                .contains("## Sorgente: Introduction to Algorithms")
                .contains("## Sorgente: Slide Lezione 04 - Heap");

        // Eliminazione del progetto NON cancella i libri né le sottolineature dei libri
        mockMvc.perform(withSession(delete("/api/v1/projects/" + projectId), marco))
                .andExpect(status().isNoContent());

        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/documents/" + cormen.getId()), marco))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Introduction to Algorithms"));
        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/documents/" + cormen.getId() + "/highlights"), marco))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void F_112_F_114_F_115_F_116_F_05_NF_12_NF_46_multiSourceTutorStudioChunksFsrsAndGdprExport() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> logCapture = new ListAppender<>();
        logCapture.start();
        rootLogger.addAppender(logCapture);

        try {
            AuthSession marco = createAndLogin("marco-ai-f10@esempio.it", "it");

            String secretPhraseCormen = "SEGRETO_CORMEN_HEAP_164_NON_LOGGARE";
            String secretPhraseSlides = "SEGRETO_SLIDE_SERIE_12_NON_LOGGARE";

            DocumentEntity cormen = createDoc(
                    marco.userId(),
                    "Cormen Algorithms",
                    "en",
                    "pdf",
                    "[p. 161] Max-Heapify fixes a single violation in O(lg n). [p. 164] Build-Max-Heap achieves O(n) bound "
                            + secretPhraseCormen
            );
            DocumentEntity slides = createDoc(
                    marco.userId(),
                    "Slide Heap 04",
                    "it",
                    "pdf",
                    "[p. 12] La sommatoria dei nodi ad altezza h converge per serie geometrica " + secretPhraseSlides
            );

            // Configura chiave BYOK OpenRouter
            WIREMOCK.stubFor(get(urlEqualTo("/openrouter/auth/key"))
                    .withHeader("Authorization", equalTo("Bearer " + OR_SECRET_KEY))
                    .willReturn(aResponse()
                            .withStatus(200)
                            .withHeader("Content-Type", "application/json")
                            .withBody("{\"data\":{\"label\":\"test\"}}")));

            mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("apiKey", OR_SECRET_KEY))))
                    .andExpect(status().isOk());

            // Crea progetto con le 2 sorgenti
            MvcResult projRes = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "title", "Algoritmi Heap",
                                    "documentIds", List.of(cormen.getId(), slides.getId())
                            ))))
                    .andExpect(status().isCreated())
                    .andReturn();
            UUID projectId = UUID.fromString(objectMapper.readTree(projRes.getResponse().getContentAsString())
                    .path("id").asText());

            // 1. Streaming SSE del Tutor multi-sorgente (F-112 backfill + F-114)
            String sseBody = """
                    data: {"choices":[{"delta":{"content":"Confrontando [S1 · Cormen Algorithms, p. 164] e [S2 · Slide Heap 04, p. 12], il costo è $O(n)$."}}],"usage":{"prompt_tokens":210,"completion_tokens":34}}

                    data: [DONE]

                    """;
            WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                    .willReturn(aResponse()
                            .withStatus(200)
                            .withHeader("Content-Type", "text/event-stream")
                            .withBody(sseBody)));

            MvcResult asyncTutor = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "projectId", projectId,
                                    "projectScopeMode", "project_sources",
                                    "action", "ask",
                                    "question", "Come dimostrano la complessità di Build-Max-Heap per serie geometrica?"
                            ))))
                    .andExpect(request().asyncStarted())
                    .andReturn();

            MvcResult completedTutor = mockMvc.perform(asyncDispatch(asyncTutor))
                    .andExpect(status().isOk())
                    .andReturn();
            assertThat(completedTutor.getResponse().getContentAsString(StandardCharsets.UTF_8))
                    .contains("[S1 · Cormen Algorithms, p. 164]")
                    .contains("[S2 · Slide Heap 04, p. 12]");

            // Verifica che il backfill abbia popolato document_chunks per entrambi i documenti
            Integer cormenChunks = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM document_chunks WHERE document_id = ?",
                    Integer.class,
                    cormen.getId()
            );
            Integer slideChunks = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM document_chunks WHERE document_id = ?",
                    Integer.class,
                    slides.getId()
            );
            assertThat(cormenChunks).isGreaterThanOrEqualTo(2);
            assertThat(slideChunks).isGreaterThanOrEqualTo(1);

            // Verifica che il prompt inviato al provider contenga entrambe le fonti S1 e S2
            WIREMOCK.verify(postRequestedFor(urlEqualTo("/openrouter/chat/completions"))
                    .withRequestBody(com.github.tomakehurst.wiremock.client.WireMock.containing("[S1 · Cormen Algorithms"))
                    .withRequestBody(com.github.tomakehurst.wiremock.client.WireMock.containing("[S2 · Slide Heap 04")));

            // 2. Studio AI multi-sorgente: Riassunto persistito sul progetto + Mazzo Flashcard risolto per fonte (F-115)
            stubOpenRouterCompletion(
                    "{\"title\":\"Sintesi Build-Max-Heap\",\"overview\":\"Il manuale e le slide convergono su O(n).\",\"keyPoints\":[{\"heading\":\"Limite lineare\",\"detail\":\"Dimostrato con serie geometrica\",\"citation\":\"[S2 · Slide Heap 04, p. 12]\"}],\"keyTerms\":[{\"term\":\"Max-Heapify\",\"definition\":\"Ripristina la proprietà in O(lg n)\",\"citation\":\"[S1 · Cormen Algorithms, p. 161]\"}]}",
                    180,
                    95
            );

            mockMvc.perform(withSession(
                            MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/studio/generate"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "kind", "summary",
                                    "scopeMode", "project_sources"
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.artifact.projectId").value(projectId.toString()))
                    .andExpect(jsonPath("$.artifact.title").value("Sintesi Build-Max-Heap"));

            stubOpenRouterCompletion(
                    "{\"cards\":[{\"type\":\"qa\",\"front\":\"Costo di Build-Max-Heap?\",\"back\":\"O(n)\",\"citation\":\"[S1 · Cormen Algorithms, p. 164]\"},{\"type\":\"qa\",\"front\":\"Quale serie usa la prova nelle slide?\",\"back\":\"Serie geometrica\",\"citation\":\"[S2 · Slide Heap 04, p. 12]\"}]}",
                    170,
                    80
            );

            MvcResult cardsGenRes = mockMvc.perform(withSession(
                            MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/studio/generate"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "kind", "flashcards",
                                    "scopeMode", "project_sources"
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.proposedCards.length()").value(2))
                    .andExpect(jsonPath("$.proposedCards[0].sourceDocumentId").value(cormen.getId().toString()))
                    .andExpect(jsonPath("$.proposedCards[1].sourceDocumentId").value(slides.getId().toString()))
                    .andReturn();
            assertThat(cardsGenRes.getResponse().getContentAsString()).contains(slides.getId().toString());

            // 3. Salva 1 carta su Cormen e 1 su Slide e verifica la coda FSRS filtrata per progetto (F-116)
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/cards"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", cormen.getId(),
                                    "type", "qa",
                                    "front", "Costo Build-Max-Heap?",
                                    "back", "O(n)",
                                    "locator", Map.of("kind", "pdf", "page", 164)
                            ))))
                    .andExpect(status().isCreated());
            mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/cards"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", slides.getId(),
                                    "type", "qa",
                                    "front", "Serie usata a p. 12?",
                                    "back", "Serie geometrica",
                                    "locator", Map.of("kind", "pdf", "page", 12)
                            ))))
                    .andExpect(status().isCreated());

            mockMvc.perform(withSession(
                            MockMvcRequestBuilders.get("/api/v1/review/queue?project=" + projectId), marco))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.dueTotal").value(2))
                    .andExpect(jsonPath("$.documentCount").value(2));

            mockMvc.perform(withSession(
                            MockMvcRequestBuilders.get("/api/v1/review/stats?project=" + projectId), marco))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.dueTodayCount").value(2))
                    .andExpect(jsonPath("$.totalCardsCount").value(2));

            // 4. Deselezionando tutte le spunte AI [ ] la generazione restituisce 400 project-sources-empty
            mockMvc.perform(withSession(
                            patch("/api/v1/projects/" + projectId + "/sources/" + cormen.getId()), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("aiEnabled", false))))
                    .andExpect(status().isOk());
            mockMvc.perform(withSession(
                            patch("/api/v1/projects/" + projectId + "/sources/" + slides.getId()), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("aiEnabled", false))))
                    .andExpect(status().isOk());

            mockMvc.perform(withSession(
                            MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/studio/generate"), marco)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "kind", "summary",
                                    "scopeMode", "project_sources"
                            ))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("project-sources-empty"));

            // 5. Esportazione GDPR ZIP include projects.json e l'artefatto di progetto in studio_artifacts.json (F-05)
            MvcResult exportRes = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/me/export"), marco))
                    .andExpect(status().isOk())
                    .andReturn();
            Map<String, String> zipFiles = readZipEntries(exportRes.getResponse().getContentAsByteArray());
            assertThat(zipFiles).containsKeys("projects.json", "studio_artifacts.json");
            assertThat(zipFiles.get("projects.json")).contains("Algoritmi Heap");
            assertThat(zipFiles.get("studio_artifacts.json")).contains("Sintesi Build-Max-Heap");

            // 6. Privacy NF-04 / NF-12: mai chiavi BYOK né testo dei libri nei log
            for (ILoggingEvent event : logCapture.list) {
                String msg = event.getFormattedMessage();
                assertThat(msg)
                        .doesNotContain(OR_SECRET_KEY)
                        .doesNotContain(secretPhraseCormen)
                        .doesNotContain(secretPhraseSlides);
            }
        } finally {
            rootLogger.detachAppender(logCapture);
        }
    }

    @Test
    void F_170_to_F_173_NF_03_projectFeynmanEnrichesRetrievalResolvesGapCardSourceAndEnforcesOwnershipFirst()
            throws Exception {
        AuthSession marco = createAndLogin("marco-proj-f17@esempio.it", "it");
        AuthSession sara = createAndLogin("sara-proj-f17@esempio.it", "it");

        DocumentEntity manuale = createDoc(
                marco.userId(),
                "Manuale Algoritmi",
                "it",
                "pdf",
                "La proprietà di Max-Heap garantisce che ogni nodo padre sia maggiore o uguale ai figli."
        );
        DocumentEntity slide = createDoc(
                marco.userId(),
                "Slide Dijkstra",
                "it",
                "pdf",
                "L'algoritmo di Dijkstra usa una coda di priorità per il rilassamento degli archi con pesi non negativi."
        );

        WIREMOCK.stubFor(get(urlEqualTo("/openrouter/auth/key"))
                .withHeader("Authorization", equalTo("Bearer " + OR_SECRET_KEY))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":{\"label\":\"test\"}}")));
        mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("apiKey", OR_SECRET_KEY))))
                .andExpect(status().isOk());

        MvcResult createProj = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Esame ASD Feynman",
                                "documentIds", List.of(manuale.getId(), slide.getId())
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        String projectId = objectMapper.readTree(createProj.getResponse().getContentAsString()).path("id").asText();

        // 1. Utente estraneo riceve 404 project-not-found ANCHE con spiegazione invalida (B4.2, NF-03)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/studio/generate"), sara)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "feynman",
                                "scopeMode", "project_sources",
                                "options", Map.of("studentExplanation", "x")
                        ))))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("project-not-found"));

        // 2. Spiegazione troppo breve su proprio progetto -> 400 PRIMA di indicizzare document_chunks (B4.2)
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/studio/generate"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", " Feynman ",
                                "scopeMode", "project_sources",
                                "options", Map.of("studentExplanation", "breve")
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("feynman-explanation-too-short"));

        Integer chunksBefore = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_chunks WHERE user_id = ?",
                Integer.class, marco.userId()
        );
        assertThat(chunksBefore).isZero();

        // 3. Query helper rimuove trattini '-' e stopword colloquiali campionando termini distribuiti (B5.1)
        String bulletExplanation = "- Allora questo capitolo parla della proprieta Max-Heap dei padri.\n"
                + "- Inoltre nella parte finale Dijkstra applica rilassamento archi con coda priorita.";
        String retrievalQuery = ProjectRetrievalService.buildFeynmanRetrievalQuery(null, bulletExplanation);
        assertThat(retrievalQuery)
                .doesNotContain("-")
                .contains("heap")
                .contains("dijkstra")
                .contains("rilassamento");

        // 4. Generazione Feynman multi-sorgente con risoluzione sourceDocumentId su gapCards (F-171, F-173)
        String feynmanProjectJson = """
                {
                  "title": "Verifica Feynman · Heap e Dijkstra",
                  "overview": "Collegamento chiaro tra heap e coda di priorità.",
                  "accuratePoints": [
                    { "concept": "Proprietà Max-Heap", "detail": "Padre >= figli.", "citation": "[S1 · Manuale Algoritmi, p. 1]" }
                  ],
                  "imprecisions": [
                    { "studentClaim": "Dijkstra funziona su tutti gli archi", "correction": "Richiede pesi non negativi.", "citation": "[S2 · Slide Dijkstra, p. 1]" }
                  ],
                  "omissions": [],
                  "gapCards": [
                    { "type": "qa", "front": "Quale ipotesi sui pesi richiede Dijkstra?", "back": "Pesi non negativi.", "citation": "[S2 · Slide Dijkstra, p. 1]" }
                  ]
                }
                """;
        stubOpenRouterCompletion(feynmanProjectJson, 800, 260);

        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects/" + projectId + "/studio/generate"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "feynman",
                                "scopeMode", "project_sources",
                                "options", Map.of("studentExplanation", bulletExplanation)
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.kind").value("feynman"))
                .andExpect(jsonPath("$.artifact.projectId").value(projectId))
                .andExpect(jsonPath("$.artifact.sourceDocumentIds[0]").value(manuale.getId().toString()))
                .andExpect(jsonPath("$.artifact.sourceDocumentIds[1]").value(slide.getId().toString()))
                .andExpect(jsonPath("$.artifact.payload.studentExplanation").value(bulletExplanation))
                .andExpect(jsonPath("$.artifact.payload.gapCards[0].sourceDocumentId").value(slide.getId().toString()));
    }

    @Test
    void ADR_0012_batchAiToggleChapterSummaryIsolationAndProjectSingleSourceArtifacts() throws Exception {
        AuthSession marco = createAndLogin("marco-adr12@ancora.study", "it");
        AuthSession sara = createAndLogin("sara-adr12@ancora.study", "it");

        DocumentEntity videoA = createDoc(
                marco.userId(),
                "Lezione 1 · Tango e Postura",
                "it",
                "media",
                "Introduzione alla postura e abbraccio aperto."
        );
        videoA.setTranscriptStatus("ready");
        videoA.setDurationMs(180_000L);
        documentRepository.save(videoA);
        jdbcTemplate.update(
                """
                INSERT INTO transcript_segments (id, user_id, document_id, idx, start_ms, end_ms, text, search_config)
                VALUES (?, ?, ?, 0, 0, 15000, 'Benvenuti alla lezione di tango sulla camminata e postura.', 'italian'),
                       (?, ?, ?, 1, 65000, 90000, 'Al minuto uno spieghiamo il pivot e la connessione nell abbraccio.', 'italian')
                """,
                UUID.randomUUID(), marco.userId(), videoA.getId(),
                UUID.randomUUID(), marco.userId(), videoA.getId()
        );

        DocumentEntity videoB = createDoc(
                marco.userId(),
                "Lezione 2 · Sicurezza AI",
                "it",
                "media",
                "Prompt injection e allineamento nei modelli linguistici."
        );
        DocumentEntity hiddenDoc = createDoc(
                marco.userId(),
                "Lezione 3 · Oscurata",
                "it",
                "media",
                "Contenuto oscurato per moderazione."
        );
        hiddenDoc.setHiddenAt(Instant.now());
        documentRepository.save(hiddenDoc);

        WIREMOCK.stubFor(get(urlEqualTo("/openrouter/auth/key"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":{\"label\":\"test\"}}")));
        mockMvc.perform(withSession(put("/api/v1/ai/keys/openrouter"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("apiKey", OR_SECRET_KEY))))
                .andExpect(status().isOk());

        MvcResult createProj = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/projects"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Playlist 100 Video",
                                "documentIds", List.of(videoA.getId(), videoB.getId())
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.aiEnabledCount").value(2))
                .andReturn();
        String projectId = objectMapper.readTree(createProj.getResponse().getContentAsString()).path("id").asText();

        // Inserisce anche un legame a un documento oscurato per verificare F-93
        jdbcTemplate.update(
                "INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled) VALUES (?, ?, 2, TRUE)",
                UUID.fromString(projectId), hiddenDoc.getId()
        );

        // 1. B1: Batch deseleziona tutte -> aiEnabledCount = 0
        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiEnabled\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aiEnabledCount").value(0));

        // 2. B1: Batch seleziona tutte -> aiEnabledCount = 2 (solo sorgenti visibili)
        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiEnabled\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aiEnabledCount").value(2));

        // 3. B1: Selezione esclusiva "Solo aperta" con ID duplicati -> solo videoA attivo
        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "aiEnabled", true,
                                "documentIds", List.of(videoA.getId(), videoA.getId()),
                                "exclusive", true
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aiEnabledCount").value(1))
                .andExpect(jsonPath("$.sources[0].aiEnabled").value(true))
                .andExpect(jsonPath("$.sources[1].aiEnabled").value(false));

        // 4. B1: Validazioni 400 (null, exclusive con aiEnabled=false) e 404 (altro utente, doc oscurato)
        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiEnabled\":true,\"documentIds\":[null]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-project-sources"));

        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "aiEnabled", false,
                                "documentIds", List.of(videoA.getId()),
                                "exclusive", true
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-project-sources"));

        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "aiEnabled", true,
                                "documentIds", List.of(hiddenDoc.getId())
                        ))))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("project-source-not-found"));

        mockMvc.perform(withSession(patch("/api/v1/projects/" + projectId + "/sources/ai-enabled"), sara)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiEnabled\":false}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("project-not-found"));

        // 5. B2: chapter_summary dentro un Progetto ignora projectId/projectScopeMode e usa solo videoA con [mm:ss]
        mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/estimate"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", videoA.getId(),
                                "action", "chapter_summary"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.wordCount").isNumber());

        stubOpenRouterCompletion("- Postura [00:00]\n- Pivot [01:05]", 120, 45);
        WIREMOCK.resetRequests();

        MvcResult asyncStream = mockMvc.perform(withSession(MockMvcRequestBuilders.post("/api/v1/ai/actions"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", videoA.getId(),
                                "projectId", projectId,
                                "projectScopeMode", "project_sources",
                                "action", "chapter_summary",
                                "chapterTitle", videoA.getTitle()
                        ))))
                .andExpect(request().asyncStarted())
                .andReturn();
        MvcResult doneStream = mockMvc.perform(asyncDispatch(asyncStream))
                .andExpect(status().isOk())
                .andReturn();

        String ssePayload = doneStream.getResponse().getContentAsString();
        assertThat(ssePayload).contains("Lezione 1");
        assertThat(ssePayload).doesNotContain("sorgenti del progetto");

        List<com.github.tomakehurst.wiremock.verification.LoggedRequest> aiCalls =
                WIREMOCK.findRequestsMatching(postRequestedFor(urlEqualTo("/openrouter/chat/completions")).build()).getRequests();
        assertThat(aiCalls).hasSize(1);
        String sentBody = aiCalls.getFirst().getBodyAsString();
        assertThat(sentBody)
                .contains("[00:00]")
                .contains("[01:05]")
                .contains("camminata e postura")
                .doesNotContain("Prompt injection");

        // 6. B4: GET /projects/{id}/studio/artifacts include artefatti single-source delle sorgenti visibili
        String singleSummaryJson = """
                {
                  "title": "Riassunto Tango",
                  "overview": "Sintesi sulla postura [00:00].",
                  "keyPoints": [{"heading": "Postura", "detail": "Asse stabile", "citation": "[00:00]"}],
                  "keyTerms": []
                }
                """;
        stubOpenRouterCompletion(singleSummaryJson, 150, 90);
        MvcResult singleArtRes = mockMvc.perform(withSession(
                        MockMvcRequestBuilders.post("/api/v1/documents/" + videoA.getId() + "/studio/generate"), marco)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "kind", "summary",
                                "rangeMode", "range",
                                "rangeLabel", "Intero video (00:00–03:00)",
                                "rangeStart", 0,
                                "rangeEnd", 180,
                                "rangeText", "[00:00] Benvenuti alla lezione di tango."
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String singleArtId = objectMapper.readTree(singleArtRes.getResponse().getContentAsString())
                .path("artifact").path("id").asText();

        mockMvc.perform(withSession(MockMvcRequestBuilders.get("/api/v1/projects/" + projectId + "/studio/artifacts"), marco))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(singleArtId))
                .andExpect(jsonPath("$[0].documentId").value(videoA.getId().toString()));
    }

    private void stubOpenRouterCompletion(String assistantContent, int inTok, int outTok) throws Exception {
        String escapedDelta = objectMapper.writeValueAsString(Map.of(
                "choices", List.of(Map.of("delta", Map.of("content", assistantContent))),
                "usage", Map.of("prompt_tokens", inTok, "completion_tokens", outTok)
        ));
        String sseBody = "data: " + escapedDelta + "\n\ndata: [DONE]\n\n";
        WIREMOCK.stubFor(post(urlEqualTo("/openrouter/chat/completions"))
                .withHeader("Authorization", equalTo("Bearer " + OR_SECRET_KEY))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "text/event-stream")
                        .withBody(sseBody)));
    }

    private AuthSession createAndLogin(String email, String locale) throws Exception {
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName("Tester F10");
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

    private DocumentEntity createDoc(UUID userId, String title, String lang, String renderKind, String extractedText) {
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore Test");
        doc.setLanguage(lang);
        doc.setSearchConfig("it".equals(lang) ? "italian" : "english");
        doc.setOriginalFormat("media".equals(renderKind) ? "mp4" : "pdf");
        doc.setRenderKind(renderKind);
        doc.setStatus("ready");
        doc.setPageCount("pdf".equals(renderKind) ? 250 : null);
        doc.setExtractedText(extractedText);
        doc.setSizeBytes(8192L);
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        return documentRepository.save(doc);
    }

    private static MockHttpServletRequestBuilder withSession(MockHttpServletRequestBuilder req, AuthSession s) {
        return req.cookie(s.sessionCookie(), s.csrfCookie()).header("X-XSRF-TOKEN", s.csrfToken());
    }

    private static Map<String, String> readZipEntries(byte[] zipBytes) throws Exception {
        Map<String, String> entries = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), new String(zis.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return entries;
    }

    private record AuthSession(UUID userId, Cookie sessionCookie, Cookie csrfCookie, String csrfToken) {
    }
}
