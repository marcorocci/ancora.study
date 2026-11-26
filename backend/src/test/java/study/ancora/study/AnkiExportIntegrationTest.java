package study.ancora.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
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
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Test unitari e di integrazione Fase 12 — Esportazione Anki (.apkg nativo SQLite + .tsv)
 * per libro, #tag, Progetto e intera libreria (ADR 0004, F-123, F-124, NF-06).
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class AnkiExportIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private RateLimitService rateLimitService;

    @BeforeEach
    void resetDb() {
        rateLimitService.resetAll();
        jdbcTemplate.execute("TRUNCATE TABLE users CASCADE");
    }

    @Test
    void F_123_unitHelpersNormalizeClozeMathJaxAndHtmlEscaping() {
        assertThat(AnkiExportService.normalizeClozeSyntax("Usa {{Heap Binario}} con {{O(log V)}}", "Heap Binario"))
                .isEqualTo("Usa {{c1::Heap Binario}} con {{c2::O(log V)}}");
        assertThat(AnkiExportService.normalizeClozeSyntax("La formula {{c2::E=mc^2}} e {{c1::c}}", ""))
                .isEqualTo("La formula {{c2::E=mc^2}} e {{c1::c}}");
        assertThat(AnkiExportService.extractClozeOrdinals("{{c2::A}} e {{c1::B}} e {{c2::C}}"))
                .containsExactly(0, 1);

        // Fallback quando la carta cloze non ha parentesi graffe ma contiene il back
        assertThat(AnkiExportService.normalizeClozeSyntax("La capitale è Roma oggi", "Roma"))
                .isEqualTo("La capitale è {{c1::Roma}} oggi");

        // HTML escaping + MathJax + valuta discorsiva preservata
        String rendered = AnkiExportService.formatRichTextForAnki(
                "Calcola $E = mc^2$ e $$\\sum_{i=1}^n i$$; <script>x</script>\nCosta $5 e $10"
        );
        assertThat(rendered)
                .contains("\\(E = mc^2\\)")
                .contains("\\[\\sum_{i=1}^n i\\]")
                .contains("&lt;script&gt;x&lt;/script&gt;")
                .contains("<br>Costa $5 e $10");

        UUID id = UUID.fromString("11111111-2222-3333-4444-555555555555");
        assertThat(AnkiExportService.deterministicGuid(id))
                .isEqualTo(AnkiExportService.deterministicGuid(id))
                .hasSize(22);
        assertThat(AnkiExportService.ankiFieldChecksum("Domanda di prova")).isPositive();
    }

    @Test
    void F_123_F_124_exportApkgAndTsvByDocumentTagProjectAndFullLibrary(@TempDir Path tempDir) throws Exception {
        SessionClient user = createSignedInUser("anki-user@esempio.it");
        SessionClient otherUser = createSignedInUser("altro-anki@esempio.it");

        DocumentEntity cormen = insertDocument(user.userId, "Introduzione agli Algoritmi", "pdf", "pdf");
        DocumentEntity slides = insertDocument(user.userId, "Slide Grafi & Heap", "pdf", "pdf");

        // Tag #Algoritmi solo su Cormen
        UUID tagId = createTag(user, "Algoritmi Esame");
        assignTags(user, cormen.getId(), List.of(tagId));

        // Progetto con entrambe le sorgenti
        UUID projectId = createProject(user, "Esame Algoritmi 2026", List.of(cormen.getId(), slides.getId()));

        // Carta 1 (QA con formula MathJax + XSS) su Cormen
        createCard(user, cormen.getId(), "qa",
                "Qual è la complessità di Dijkstra con $Heap$ e <script>evil()</script>?",
                "$$O((V + E) \\log V)$$ su lista di adiacenza.",
                "Ad ogni iterazione estrae il vertice minimo.",
                Map.of("kind", "pdf", "page", 658));

        // Carta 2 (Cloze multi-buco bare {{...}}) su Cormen
        createCard(user, cormen.getId(), "cloze",
                "Bellman-Ford gestisce pesi {{negativi}} in tempo {{O(VE)}}.",
                "negativi, O(VE)",
                "A differenza di Dijkstra, Bellman-Ford tollera archi negativi.",
                Map.of("kind", "pdf", "page", 662));

        // Carta 3 (QA) su Slide
        createCard(user, slides.getId(), "qa",
                "Quale heap usiamo nello scritto?",
                "Heap Binario con Decrease-Key in $O(\\log V)$.",
                null,
                Map.of("kind", "pdf", "page", 14));

        // 1. Export .apkg del Progetto (3 note, 4 carte perché la cloze ha c1 e c2!)
        MvcResult projApkgRes = mockMvc.perform(user.auth(
                        get("/api/v1/cards/export")
                                .param("format", "apkg")
                                .param("project", projectId.toString())))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.containsString(".apkg")))
                .andReturn();

        byte[] apkgBytes = projApkgRes.getResponse().getContentAsByteArray();
        Map<String, byte[]> entries = unzipAll(apkgBytes);
        assertThat(entries).containsKeys("collection.anki2", "media");
        assertThat(new String(entries.get("media"), StandardCharsets.UTF_8)).isEqualTo("{}");

        Path dbFile = tempDir.resolve("proj-collection.anki2");
        Files.write(dbFile, entries.get("collection.anki2"));

        List<String> firstExportGuids = new ArrayList<>();
        try (Connection conn = DriverManager.getConnection("jdbc:sqlite:" + dbFile.toAbsolutePath());
             Statement st = conn.createStatement()) {

            try (ResultSet rs = st.executeQuery("SELECT ver, models, decks, dconf, conf FROM col WHERE id = 1")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt("ver")).isEqualTo(11);
                JsonNode models = objectMapper.readTree(rs.getString("models"));
                assertThat(models.has(String.valueOf(AnkiExportService.MODEL_ID_BASIC))).isTrue();
                assertThat(models.has(String.valueOf(AnkiExportService.MODEL_ID_CLOZE))).isTrue();
                assertThat(models.get(String.valueOf(AnkiExportService.MODEL_ID_CLOZE)).get("type").asInt())
                        .isEqualTo(1);

                JsonNode decks = objectMapper.readTree(rs.getString("decks"));
                List<String> deckNames = new ArrayList<>();
                decks.elements().forEachRemaining(d -> deckNames.add(d.get("name").asText()));
                assertThat(deckNames).contains(
                        "Default",
                        "Ancora::Esame Algoritmi 2026::Introduzione agli Algoritmi",
                        "Ancora::Esame Algoritmi 2026::Slide Grafi & Heap"
                );
            }

            try (ResultSet rs = st.executeQuery("SELECT guid, mid, tags, flds, csum FROM notes ORDER BY id ASC")) {
                int noteCount = 0;
                boolean sawMathAndEscapedXss = false;
                boolean sawMultiCloze = false;
                while (rs.next()) {
                    noteCount++;
                    firstExportGuids.add(rs.getString("guid"));
                    long mid = rs.getLong("mid");
                    String tags = rs.getString("tags");
                    String flds = rs.getString("flds");
                    assertThat(rs.getLong("csum")).isPositive();
                    assertThat(tags).contains(" ancora ").contains("progetto::Esame_Algoritmi_2026");

                    if (mid == AnkiExportService.MODEL_ID_BASIC && flds.contains("Dijkstra")) {
                        sawMathAndEscapedXss = true;
                        assertThat(flds).contains("\\(Heap\\)")
                                .contains("\\[O((V + E) \\log V)\\]")
                                .contains("&lt;script&gt;evil()&lt;/script&gt;")
                                .contains("http://localhost:5173/read/" + cormen.getId() + "?page=658");
                        assertThat(tags).contains("Algoritmi_Esame");
                    }
                    if (mid == AnkiExportService.MODEL_ID_CLOZE) {
                        sawMultiCloze = true;
                        assertThat(flds).contains("{{c1::negativi}}").contains("{{c2::O(VE)}}");
                    }
                }
                assertThat(noteCount).isEqualTo(3);
                assertThat(sawMathAndEscapedXss).isTrue();
                assertThat(sawMultiCloze).isTrue();
            }

            // 3 note -> 4 carte (QA=1, Cloze c1+c2=2, QA=1)
            try (ResultSet rs = st.executeQuery("SELECT COUNT(*), MAX(ord) FROM cards")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getInt(1)).isEqualTo(4);
                assertThat(rs.getInt(2)).isEqualTo(1);
            }
        }

        // Seconda esportazione produce gli stessi GUID deterministici (zero duplicati in Anki)
        MvcResult projApkgRes2 = mockMvc.perform(user.auth(
                        get("/api/v1/cards/export").param("format", "apkg").param("project", projectId.toString())))
                .andExpect(status().isOk())
                .andReturn();
        Path dbFile2 = tempDir.resolve("proj-collection-2.anki2");
        Files.write(dbFile2, unzipAll(projApkgRes2.getResponse().getContentAsByteArray()).get("collection.anki2"));
        List<String> secondExportGuids = new ArrayList<>();
        try (Connection conn = DriverManager.getConnection("jdbc:sqlite:" + dbFile2.toAbsolutePath());
             Statement st = conn.createStatement();
             ResultSet rs = st.executeQuery("SELECT guid FROM notes ORDER BY id ASC")) {
            while (rs.next()) {
                secondExportGuids.add(rs.getString("guid"));
            }
        }
        assertThat(secondExportGuids).isEqualTo(firstExportGuids);

        // 2. Export .tsv per #tag (solo le 2 carte di Cormen)
        MvcResult tagTsvRes = mockMvc.perform(user.auth(
                        get("/api/v1/cards/export")
                                .param("format", "tsv")
                                .param("tag", tagId.toString())))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.containsString(".tsv")))
                .andReturn();
        String tsv = tagTsvRes.getResponse().getContentAsString(StandardCharsets.UTF_8);
        List<String> tsvLines = tsv.lines().toList();
        assertThat(tsvLines.get(0)).isEqualTo("#separator:tab");
        assertThat(tsvLines.get(1)).isEqualTo("#html:true");
        assertThat(tsvLines.get(2)).isEqualTo("#notetype column:1");
        assertThat(tsvLines.get(3)).isEqualTo("#deck column:2");
        assertThat(tsvLines.get(4)).isEqualTo("#tags column:6");
        assertThat(tsvLines).hasSize(7); // 5 direttive + 2 carte di Cormen
        assertThat(tsvLines.get(5).split("\t", -1)).hasSize(6);
        assertThat(tsvLines.get(5)).contains("Ancora::#Algoritmi Esame::Introduzione agli Algoritmi");

        // 3. Export .apkg per singolo documento (solo Slide -> 1 carta)
        MvcResult docApkgRes = mockMvc.perform(user.auth(
                        get("/api/v1/cards/export")
                                .param("format", "apkg")
                                .param("document", slides.getId().toString())))
                .andExpect(status().isOk())
                .andReturn();
        Path docDb = tempDir.resolve("doc-collection.anki2");
        Files.write(docDb, unzipAll(docApkgRes.getResponse().getContentAsByteArray()).get("collection.anki2"));
        try (Connection conn = DriverManager.getConnection("jdbc:sqlite:" + docDb.toAbsolutePath());
             Statement st = conn.createStatement();
             ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM cards")) {
            assertThat(rs.next()).isTrue();
            assertThat(rs.getInt(1)).isEqualTo(1);
        }

        // 4. Errori e isolamento: formato invalido -> 400, scope vuoto -> 409, risorsa altro utente -> 404
        mockMvc.perform(user.auth(get("/api/v1/cards/export").param("format", "xml")))
                .andExpect(status().isBadRequest());

        mockMvc.perform(otherUser.auth(get("/api/v1/cards/export").param("format", "apkg")))
                .andExpect(status().isConflict());

        mockMvc.perform(otherUser.auth(
                        get("/api/v1/cards/export").param("document", cormen.getId().toString())))
                .andExpect(status().isNotFound());
    }

    private static Map<String, byte[]> unzipAll(byte[] zipBytes) throws Exception {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), zis.readAllBytes());
            }
        }
        return entries;
    }

    private UUID createTag(SessionClient user, String name) throws Exception {
        MvcResult res = mockMvc.perform(user.auth(post("/api/v1/tags")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", name)))))
                .andExpect(status().isCreated())
                .andReturn();
        return UUID.fromString(objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asText());
    }

    private void assignTags(SessionClient user, UUID docId, List<UUID> tagIds) throws Exception {
        mockMvc.perform(user.auth(put("/api/v1/documents/" + docId + "/tags")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("tagIds", tagIds)))))
                .andExpect(status().isOk());
    }

    private UUID createProject(SessionClient user, String title, List<UUID> docIds) throws Exception {
        MvcResult res = mockMvc.perform(user.auth(post("/api/v1/projects")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", title,
                                "color", "ink",
                                "documentIds", docIds
                        )))))
                .andExpect(status().isCreated())
                .andReturn();
        return UUID.fromString(objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asText());
    }

    private void createCard(
            SessionClient user,
            UUID docId,
            String type,
            String front,
            String back,
            String quote,
            Map<String, Object> locator
    ) throws Exception {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("documentId", docId);
        payload.put("type", type);
        payload.put("front", front);
        payload.put("back", back);
        if (quote != null) {
            payload.put("originQuote", quote);
        }
        payload.put("locator", locator);
        mockMvc.perform(user.auth(post("/api/v1/cards")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload))))
                .andExpect(status().isCreated());
    }

    private DocumentEntity insertDocument(UUID userId, String title, String format, String renderKind) {
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setOriginalFormat(format);
        doc.setRenderKind(renderKind);
        doc.setSizeBytes(1024L);
        doc.setPageCount(700);
        doc.setStatus("ready");
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        return documentRepository.save(doc);
    }

    private SessionClient createSignedInUser(String email) throws Exception {
        UUID userId = UUID.randomUUID();
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(userId);
        user.setEmail(email);
        user.setPasswordHash(passwordEncoder.encode("PasswordAnki2026!"));
        user.setDisplayName("Test Anki");
        user.setRole("user");
        user.setStatus("active");
        user.setPlan("free");
        user.setEmailVerifiedAt(now);
        user.setAgeConfirmedAt(now);
        user.setTermsAcceptedAt(now);
        user.setLastActiveAt(now);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);
        userRepository.save(user);

        UserSettingsEntity settings = new UserSettingsEntity();
        settings.setUserId(userId);
        settings.setUpdatedAt(now);
        settingsRepository.save(settings);

        MvcResult preCsrf = mockMvc.perform(get("/api/v1/system/status"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie initialXsrf = preCsrf.getResponse().getCookie("XSRF-TOKEN");
        assertThat(initialXsrf).isNotNull();

        MvcResult login = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(initialXsrf)
                        .header("X-XSRF-TOKEN", initialXsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "PasswordAnki2026!"
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = login.getResponse().getCookie("ANCORA_SESSION");
        assertThat(sessionCookie).isNotNull();

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/me").cookie(sessionCookie))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrf = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie effectiveXsrf = xsrf != null ? xsrf : initialXsrf;
        return new SessionClient(userId, sessionCookie, effectiveXsrf, effectiveXsrf.getValue());
    }

    private record SessionClient(UUID userId, Cookie sessionCookie, Cookie xsrfCookie, String xsrfToken) {
        MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder builder) {
            builder.cookie(sessionCookie);
            if (xsrfCookie != null) {
                builder.cookie(xsrfCookie);
                builder.header("X-XSRF-TOKEN", xsrfToken);
            }
            return builder;
        }
    }
}
