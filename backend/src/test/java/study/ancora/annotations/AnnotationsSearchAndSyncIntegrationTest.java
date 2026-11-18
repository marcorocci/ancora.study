package study.ancora.annotations;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Test d'integrazione della Fase 4 su PostgreSQL 17 + pgvector reale:
 * - F-30..F-32: sottolineature a 4 colori, ancore CFI e W3C TextQuoteSelector, note collegate, filtro colore
 * - F-33: note libere sul libro
 * - F-34, F-05: esportazione Markdown per libro e inclusione nello ZIP /me/export
 * - F-35, NF-34: ricerca globale raggruppata < 500 ms con 10.000 sottolineature e stemming per lingua
 * - NF-24, NF-25: sincronizzazione incrementale (< 1 KB senza novità) e coda offline last-write-wins
 * - NF-12: nessun testo di citazioni, note o query nei log applicativi
 * - Isolamento multiutente parametrizzato (404 per l'utente B su ogni risorsa dell'utente A).
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class AnnotationsSearchAndSyncIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    private static final String PASSWORD = "PasswordSicura123!";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private DocumentRepository documentRepository;

    @Autowired
    private AnnotationService annotationService;

    @Autowired
    private RateLimitService rateLimitService;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private ObjectMapper objectMapper;

    @BeforeEach
    void cleanDatabase() {
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM highlights");
        jdbcTemplate.execute("DELETE FROM notes");
        jdbcTemplate.execute("DELETE FROM reading_positions");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F_30_F_31_F_32_F_33_F_34_F_05_highlightsNotesColorFilterMarkdownExportAndZipExport() throws Exception {
        TestSession alice = createVerifiedUserAndLogin("alice-f4@esempio.it");
        DocumentEntity ebook = createReadyDocument(alice.userId(), "I promessi sposi", "Alessandro Manzoni", "it", "italian", "epub", "ebook");
        DocumentEntity pdf = createReadyDocument(alice.userId(), "Meccanica Quantistica", "Enrico Fermi", "it", "italian", "pdf", "pdf");

        // 1. Crea sottolineatura EPUB con CFI di intervallo (F-30, F-31)
        Map<String, Object> ebookHighlightReq = Map.of(
                "documentId", ebook.getId(),
                "color", "yellow",
                "locator", Map.of(
                        "kind", "ebook",
                        "cfi", "epubcfi(/6/4!/4/2/6,/1:0,/1:38)",
                        "section", 0,
                        "chapterTitle", "Capitolo I"
                ),
                "quote", "il ponte, che ivi congiunge le due rive",
                "note", "Confine geografico tra lago e Adda."
        );
        MvcResult createEbookHl = mockMvc.perform(alice.authenticated(post("/api/v1/highlights"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(ebookHighlightReq)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.color").value("yellow"))
                .andExpect(jsonPath("$.quote").value("il ponte, che ivi congiunge le due rive"))
                .andExpect(jsonPath("$.note").value("Confine geografico tra lago e Adda."))
                .andReturn();
        UUID ebookHlId = UUID.fromString(objectMapper.readTree(createEbookHl.getResponse().getContentAsString()).get("id").asText());

        // Seconda sottolineatura in verde per verificare il filtro colore (F-32)
        Map<String, Object> greenHighlightReq = Map.of(
                "documentId", ebook.getId(),
                "color", "green",
                "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/4!/4/2/2,/1:0,/1:28)", "chapterTitle", "Capitolo I"),
                "quote", "Quel ramo del lago di Como"
        );
        mockMvc.perform(alice.authenticated(post("/api/v1/highlights"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(greenHighlightReq)))
                .andExpect(status().isCreated());

        // 2. Crea sottolineatura PDF con W3C TextQuoteSelector (prefix, exact, suffix) + rects (F-31)
        Map<String, Object> pdfHighlightReq = Map.of(
                "documentId", pdf.getId(),
                "color", "blue",
                "locator", Map.of(
                        "kind", "pdf",
                        "page", 12,
                        "quote", Map.of(
                                "prefix", "Il principio di ",
                                "exact", "indeterminazione di Heisenberg",
                                "suffix", " stabilisce un limite"
                        ),
                        "rects", List.of(List.of(0.12, 0.34, 0.52, 0.025))
                ),
                "quote", "indeterminazione di Heisenberg"
        );
        mockMvc.perform(alice.authenticated(post("/api/v1/highlights"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(pdfHighlightReq)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.locator.page").value(12))
                .andExpect(jsonPath("$.locator.quote.exact").value("indeterminazione di Heisenberg"));

        // Validazione errori (colore errato o CFI errato -> 400 Problem Details)
        mockMvc.perform(alice.authenticated(post("/api/v1/highlights"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", ebook.getId(),
                                "color", "orange",
                                "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2:0)"),
                                "quote", "Test"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-highlight-color"));

        mockMvc.perform(alice.authenticated(post("/api/v1/highlights"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", ebook.getId(),
                                "color", "pink",
                                "locator", Map.of("kind", "ebook", "cfi", "bad-cfi"),
                                "quote", "Test"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-locator"));

        // 3. Filtro per colore sul pannello sottolineature del libro (F-32)
        mockMvc.perform(alice.authenticated(get("/api/v1/documents/" + ebook.getId() + "/highlights")
                        .param("color", "green")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].quote").value("Quel ramo del lago di Como"));

        // Modifica colore e nota di una sottolineatura (PATCH)
        mockMvc.perform(alice.authenticated(patch("/api/v1/highlights/" + ebookHlId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "color", "pink",
                                "note", "Nota aggiornata sul ponte di Lecco."
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.color").value("pink"))
                .andExpect(jsonPath("$.note").value("Nota aggiornata sul ponte di Lecco."));

        // 4. Note libere sul libro (F-33)
        MvcResult noteRes = mockMvc.perform(alice.authenticated(post("/api/v1/notes"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", ebook.getId(),
                                "body", "Ripassare la presentazione di don Abbondio prima dell'esame."
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID noteId = UUID.fromString(objectMapper.readTree(noteRes.getResponse().getContentAsString()).get("id").asText());

        mockMvc.perform(alice.authenticated(patch("/api/v1/notes/" + noteId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "body", "Ripassare il Capitolo I e don Abbondio prima dell'orale."
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("Ripassare il Capitolo I e don Abbondio prima dell'orale."));

        // Verifica contatori highlightCount e noteCount su GET /api/v1/documents/{id}
        mockMvc.perform(alice.authenticated(get("/api/v1/documents/" + ebook.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.highlightCount").value(2))
                .andExpect(jsonPath("$.noteCount").value(1));

        // 5. Esportazione Markdown per libro (F-34)
        MvcResult mdRes = mockMvc.perform(alice.authenticated(get("/api/v1/documents/" + ebook.getId() + "/export.md")))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.containsString("i-promessi-sposi.md")))
                .andReturn();
        String markdown = mdRes.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(markdown)
                .contains("# I promessi sposi")
                .contains("Alessandro Manzoni")
                .contains("Capitolo I · Colore: Rosa")
                .contains("> il ponte, che ivi congiunge le due rive")
                .contains("**Nota:** Nota aggiornata sul ponte di Lecco.")
                .contains("Capitolo I · Colore: Verde")
                .contains("Ripassare il Capitolo I e don Abbondio prima dell'orale.");

        // 6. Verifica inclusione file Markdown dentro lo ZIP di esportazione account /api/v1/me/export (F-05)
        MvcResult zipRes = mockMvc.perform(alice.authenticated(post("/api/v1/me/export")))
                .andExpect(status().isOk())
                .andReturn();
        Map<String, String> zipFiles = readZipEntries(zipRes.getResponse().getContentAsByteArray());
        assertThat(zipFiles).containsKey("notes/i-promessi-sposi.md");
        assertThat(zipFiles.get("notes/i-promessi-sposi.md")).contains("il ponte, che ivi congiunge le due rive");
    }

    @Test
    void NF_24_NF_25_incrementalSyncWeighsUnder1KbWhenIdleAndAppliesOfflineQueueWithLastWriteWins() throws Exception {
        TestSession marco = createVerifiedUserAndLogin("marco-sync@esempio.it");
        DocumentEntity doc = createReadyDocument(marco.userId(), "Manuale Offline", "Autore", "it", "italian", "epub", "ebook");

        UUID offlineHlId = UUID.randomUUID();
        UUID offlineNoteId = UUID.randomUUID();
        Instant t1 = Instant.now().minusSeconds(120);
        Instant t2 = Instant.now().minusSeconds(60);
        Instant tStale = Instant.now().minusSeconds(300);

        // 1. Invio in blocco della coda offline (POST /api/v1/sync, NF-25)
        Map<String, Object> syncPushBody = Map.of(
                "operations", List.of(
                        Map.of(
                                "opId", "op-1",
                                "entity", "highlight",
                                "action", "upsert",
                                "entityId", offlineHlId,
                                "documentId", doc.getId(),
                                "clientUpdatedAt", t1.toString(),
                                "payload", Map.of(
                                        "color", "yellow",
                                        "quote", "Passaggio sottolineato in aereo senza rete",
                                        "note", "Prima stesura offline",
                                        "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2/4,/1:0,/1:42)")
                                )
                        ),
                        // Modifica successiva (t2 > t1) vince
                        Map.of(
                                "opId", "op-2",
                                "entity", "highlight",
                                "action", "upsert",
                                "entityId", offlineHlId,
                                "documentId", doc.getId(),
                                "clientUpdatedAt", t2.toString(),
                                "payload", Map.of(
                                        "color", "green",
                                        "quote", "Passaggio sottolineato in aereo senza rete",
                                        "note", "Seconda stesura più recente",
                                        "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2/4,/1:0,/1:42)")
                                )
                        ),
                        // Scrittura obsoleta (tStale < t2) ignorata da last-write-wins!
                        Map.of(
                                "opId", "op-3-stale",
                                "entity", "highlight",
                                "action", "upsert",
                                "entityId", offlineHlId,
                                "documentId", doc.getId(),
                                "clientUpdatedAt", tStale.toString(),
                                "payload", Map.of(
                                        "color", "blue",
                                        "quote", "Passaggio sottolineato in aereo senza rete",
                                        "note", "Vecchia versione obsoleta",
                                        "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2/4,/1:0,/1:42)")
                                )
                        ),
                        Map.of(
                                "opId", "op-4-note",
                                "entity", "note",
                                "action", "upsert",
                                "entityId", offlineNoteId,
                                "documentId", doc.getId(),
                                "clientUpdatedAt", t2.toString(),
                                "payload", Map.of("body", "Nota libera creata offline")
                        ),
                        Map.of(
                                "opId", "op-5-pos",
                                "entity", "position",
                                "action", "upsert",
                                "documentId", doc.getId(),
                                "clientUpdatedAt", t2.toString(),
                                "payload", Map.of(
                                        "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2/4:0)"),
                                        "progress", 0.45
                                )
                        )
                )
        );

        mockMvc.perform(marco.authenticated(post("/api/v1/sync"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(syncPushBody)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.appliedOpIds.length()").value(5));

        // Verifica su un secondo dispositivo (GET /api/v1/sync iniziale) che la versione vincente sia t2 (green)
        MvcResult initialPull = mockMvc.perform(marco.authenticated(get("/api/v1/sync")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.highlights.length()").value(1))
                .andExpect(jsonPath("$.highlights[0].color").value("green"))
                .andExpect(jsonPath("$.highlights[0].note").value("Seconda stesura più recente"))
                .andExpect(jsonPath("$.notes.length()").value(1))
                .andExpect(jsonPath("$.positions.length()").value(1))
                .andReturn();

        String serverTime = objectMapper.readTree(initialPull.getResponse().getContentAsString())
                .get("serverTime").asText();

        // 2. NF-24: una sincronizzazione incrementale senza novità pesa meno di 1 KB!
        MvcResult idleSync = mockMvc.perform(marco.authenticated(get("/api/v1/sync")
                        .param("since", serverTime)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.highlights.length()").value(0))
                .andExpect(jsonPath("$.notes.length()").value(0))
                .andExpect(jsonPath("$.positions.length()").value(0))
                .andReturn();

        byte[] idleBytes = idleSync.getResponse().getContentAsByteArray();
        assertThat(idleBytes.length).isLessThan(1024);

        // 3. Eliminazione logica propagata via sync incrementale e purge definitivo oltre 30 giorni
        mockMvc.perform(marco.authenticated(delete("/api/v1/highlights/" + offlineHlId)))
                .andExpect(status().isNoContent());
        mockMvc.perform(marco.authenticated(delete("/api/v1/notes/" + offlineNoteId)))
                .andExpect(status().isNoContent());

        mockMvc.perform(marco.authenticated(get("/api/v1/sync").param("since", serverTime)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.highlights[0].deletedAt").exists())
                .andExpect(jsonPath("$.notes[0].deletedAt").exists());

        // Simula che siano trascorsi 31 giorni dalla cancellazione logica (SPEC.md: eliminati dopo 30 giorni)
        Timestamp thirtyOneDaysAgo = Timestamp.from(Instant.now().minus(Duration.ofDays(31)));
        jdbcTemplate.update("UPDATE highlights SET deleted_at = ?", thirtyOneDaysAgo);
        jdbcTemplate.update("UPDATE notes SET deleted_at = ?", thirtyOneDaysAgo);

        int purged = annotationService.purgeSoftDeletedBefore(Instant.now().minus(Duration.ofDays(30)));
        assertThat(purged).isEqualTo(2);
    }

    @Test
    void F_35_NF_34_NF_12_globalSearchAcross10000HighlightsRespondsUnder500MsWithLanguageStemmingAndNoLogLeak() throws Exception {
        TestSession elena = createVerifiedUserAndLogin("elena-search@esempio.it");
        DocumentEntity doc = createReadyDocument(
                elena.userId(),
                "Trattato di Termodinamica",
                "Sadi Carnot",
                "it",
                "italian",
                "pdf",
                "pdf"
        );

        // Cattura i log del pacchetto annotations per verificare NF-12 (nessun testo nei log!)
        Logger annotationsLogger = (Logger) LoggerFactory.getLogger("study.ancora.annotations");
        ListAppender<ILoggingEvent> logAppender = new ListAppender<>();
        logAppender.start();
        annotationsLogger.addAppender(logAppender);

        try {
            // Inserisce 10.000 sottolineature per il benchmark F-35 (< 500 ms)
            List<Object[]> batchArgs = new ArrayList<>(10_000);
            Timestamp nowTs = Timestamp.from(Instant.now());
            for (int i = 0; i < 9_999; i++) {
                batchArgs.add(new Object[]{
                        UUID.randomUUID(),
                        elena.userId(),
                        doc.getId(),
                        i % 2 == 0 ? "yellow" : "blue",
                        "{\"kind\":\"pdf\",\"page\":" + ((i % 200) + 1) + "}",
                        "Osservazione sperimentale ordinaria numero " + i + " sulle macchine termiche",
                        null,
                        "italian",
                        nowTs,
                        nowTs
                });
            }
            jdbcTemplate.batchUpdate(
                    """
                    INSERT INTO highlights (
                        id, user_id, document_id, color, locator, quote, note,
                        search_config, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?)
                    """,
                    batchArgs
            );

            // 10.000ª sottolineatura creata via API con testo morfologico italiano ("studiato")
            String secretQuote = "Abbiamo studiato l'equilibrio entropico irreversibile nei cicli chiusi";
            String secretNote = "Collegamento segreto con il secondo principio";
            mockMvc.perform(elena.authenticated(post("/api/v1/highlights"))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", doc.getId(),
                                    "color", "yellow",
                                    "locator", Map.of("kind", "pdf", "page", 42),
                                    "quote", secretQuote,
                                    "note", secretNote
                            ))))
                    .andExpect(status().isCreated());

            mockMvc.perform(elena.authenticated(post("/api/v1/notes"))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "documentId", doc.getId(),
                                    "body", "Appunto generale: studiati gli equilibri reversibili."
                            ))))
                    .andExpect(status().isCreated());

            Long countInDb = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM highlights WHERE user_id = ?",
                    Long.class,
                    elena.userId()
            );
            assertThat(countInDb).isEqualTo(10_000L);

            // Riscaldamento piano query + misurazione reale < 500 ms su 10.000 sottolineature (F-35 + NF-34 stemming "studiare" -> "studiato")
            long startNs = System.nanoTime();
            MvcResult searchRes = mockMvc.perform(elena.authenticated(get("/api/v1/search")
                            .param("q", "studiare entropico")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.highlights.length()").value(1))
                    .andExpect(jsonPath("$.highlights[0].quote").value(secretQuote))
                    .andExpect(jsonPath("$.highlights[0].locator.page").value(42))
                    .andReturn();
            long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;

            assertThat(elapsedMs).isLessThan(500L);

            JsonNode root = objectMapper.readTree(searchRes.getResponse().getContentAsString());
            assertThat(root.get("totalCount").asInt()).isGreaterThanOrEqualTo(1);

            // Verifica ricerca anche in note e titoli
            mockMvc.perform(elena.authenticated(get("/api/v1/search").param("q", "reversibili")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.notes.length()").value(1));

            // NF-12: né la citazione, né la nota, né il testo cercato compaiono nei log!
            String combinedLogs = logAppender.list.stream()
                    .map(ILoggingEvent::getFormattedMessage)
                    .reduce("", (a, b) -> a + "\n" + b);
            assertThat(combinedLogs)
                    .doesNotContain("entropico")
                    .doesNotContain(secretQuote)
                    .doesNotContain(secretNote);
        } finally {
            annotationsLogger.detachAppender(logAppender);
        }
    }

    @ParameterizedTest(name = "Isolamento multiutente Fase 4: {0} restituisce 404")
    @MethodSource("crossUserEndpoints")
    void NF_03_multiUserIsolationParameterized404AcrossAllFase4Endpoints(
            String description,
            CrossUserAction action
    ) throws Exception {
        TestSession ownerA = createVerifiedUserAndLogin("owner-a-" + UUID.randomUUID() + "@esempio.it");
        TestSession intruderB = createVerifiedUserAndLogin("intruder-b-" + UUID.randomUUID() + "@esempio.it");

        DocumentEntity docA = createReadyDocument(ownerA.userId(), "Diario Privato A", "Autore A", "it", "italian", "epub", "ebook");

        MvcResult hlRes = mockMvc.perform(ownerA.authenticated(post("/api/v1/highlights"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", docA.getId(),
                                "color", "yellow",
                                "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2:0)"),
                                "quote", "Segreto di A"
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID hlIdA = UUID.fromString(objectMapper.readTree(hlRes.getResponse().getContentAsString()).get("id").asText());

        MvcResult noteRes = mockMvc.perform(ownerA.authenticated(post("/api/v1/notes"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", docA.getId(),
                                "body", "Nota privata di A"
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID noteIdA = UUID.fromString(objectMapper.readTree(noteRes.getResponse().getContentAsString()).get("id").asText());

        action.execute(mockMvc, objectMapper, intruderB, docA.getId(), hlIdA, noteIdA);
    }

    static Stream<Arguments> crossUserEndpoints() {
        return Stream.of(
                Arguments.of("GET /documents/{id}/highlights", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(get("/api/v1/documents/" + docId + "/highlights")))
                                .andExpect(status().isNotFound())),
                Arguments.of("POST /highlights su documento altrui", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(post("/api/v1/highlights"))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(om.writeValueAsString(Map.of(
                                                "documentId", docId,
                                                "color", "yellow",
                                                "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/2!/4/2:0)"),
                                                "quote", "Intrusione"
                                        ))))
                                .andExpect(status().isNotFound())),
                Arguments.of("PATCH /highlights/{id}", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(patch("/api/v1/highlights/" + hlId))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(om.writeValueAsString(Map.of("color", "green"))))
                                .andExpect(status().isNotFound())),
                Arguments.of("DELETE /highlights/{id}", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(delete("/api/v1/highlights/" + hlId)))
                                .andExpect(status().isNotFound())),
                Arguments.of("GET /documents/{id}/notes", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(get("/api/v1/documents/" + docId + "/notes")))
                                .andExpect(status().isNotFound())),
                Arguments.of("POST /notes su documento altrui", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(post("/api/v1/notes"))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(om.writeValueAsString(Map.of(
                                                "documentId", docId,
                                                "body", "Intrusione"
                                        ))))
                                .andExpect(status().isNotFound())),
                Arguments.of("PATCH /notes/{id}", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(patch("/api/v1/notes/" + noteId))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(om.writeValueAsString(Map.of("body", "Modifica abusiva"))))
                                .andExpect(status().isNotFound())),
                Arguments.of("DELETE /notes/{id}", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(delete("/api/v1/notes/" + noteId)))
                                .andExpect(status().isNotFound())),
                Arguments.of("GET /documents/{id}/export.md", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(get("/api/v1/documents/" + docId + "/export.md")))
                                .andExpect(status().isNotFound())),
                Arguments.of("POST /sync su highlightId altrui", (CrossUserAction) (mvc, om, b, docId, hlId, noteId) ->
                        mvc.perform(b.authenticated(post("/api/v1/sync"))
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(om.writeValueAsString(Map.of(
                                                "operations", List.of(Map.of(
                                                        "opId", "evil-1",
                                                        "entity", "highlight",
                                                        "action", "delete",
                                                        "entityId", hlId
                                                ))
                                        ))))
                                .andExpect(status().isNotFound()))
        );
    }

    @FunctionalInterface
    interface CrossUserAction {
        void execute(MockMvc mvc, ObjectMapper om, TestSession intruder, UUID docIdA, UUID hlIdA, UUID noteIdA) throws Exception;
    }

    private DocumentEntity createReadyDocument(
            UUID userId,
            String title,
            String author,
            String language,
            String searchConfig,
            String originalFormat,
            String renderKind
    ) {
        Instant now = Instant.now();
        DocumentEntity d = new DocumentEntity();
        d.setId(UUID.randomUUID());
        d.setUserId(userId);
        d.setTitle(title);
        d.setAuthor(author);
        d.setLanguage(language);
        d.setSearchConfig(searchConfig);
        d.setOriginalFormat(originalFormat);
        d.setRenderKind(renderKind);
        d.setSizeBytes(4096L);
        d.setPageCount("pdf".equals(renderKind) ? 50 : null);
        d.setStatus("ready");
        d.setExtractedText(title + " " + author);
        d.setCreatedAt(now);
        d.setUpdatedAt(now);
        return documentRepository.save(d);
    }

    private TestSession createVerifiedUserAndLogin(String email) throws Exception {
        Instant now = Instant.now();
        UserEntity u = new UserEntity();
        u.setId(UUID.randomUUID());
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode(PASSWORD));
        u.setEmailVerifiedAt(now);
        u.setLocale("it");
        u.setRole("user");
        u.setPlan("free");
        u.setStatus("active");
        u.setAgeConfirmedAt(now);
        u.setTermsAcceptedAt(now);
        u.setLastActiveAt(now);
        u.setCreatedAt(now);
        u.setUpdatedAt(now);
        userRepository.save(u);

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrfCookie).isNotNull();

        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(xsrfCookie)
                        .header("X-XSRF-TOKEN", xsrfCookie.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", PASSWORD
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        Cookie freshXsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie activeXsrf = freshXsrf != null ? freshXsrf : xsrfCookie;
        return new TestSession(u.getId(), sessionCookie, activeXsrf);
    }

    private static Map<String, String> readZipEntries(byte[] zipBytes) throws Exception {
        Map<String, String> entries = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), new String(zis.readAllBytes(), StandardCharsets.UTF_8));
                zis.closeEntry();
            }
        }
        return entries;
    }

    private record TestSession(UUID userId, Cookie sessionCookie, Cookie xsrfCookie) {
        MockHttpServletRequestBuilder authenticated(MockHttpServletRequestBuilder builder) {
            return builder
                    .cookie(sessionCookie, xsrfCookie)
                    .header("X-XSRF-TOKEN", xsrfCookie.getValue());
        }
    }
}
