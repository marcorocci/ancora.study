package study.ancora.annotations;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.storage.StorageProperties;

/**
 * Test d'integrazione Fase 14A — Offline completo dei contenuti su PostgreSQL 17 + Garage S3 reale:
 * - F-142, NF-24, NF-25: paginazione a cursore composito su GET /api/v1/sync oltre 200 elementi
 *   (450 carte, 260 sottolineature, 220 note, 230 posizioni, anche con timestamp identici),
 *   zero duplicati, zero salti, < 1 KB senza novità, 400 su cursore invalido, isolamento NF-03.
 * - F-140, F-70, NF-05: sizeBytes ed ETag nelle risposte content-url e media/content,
 *   intent=offline non aggiorna last_opened_at, YouTube rifiutato 400, utente B rifiutato 404.
 * - Spike reale Garage v1.0.1: Range + ETag/If-Match quando lo stesso oggetto viene riscritto (OCR).
 * - F-143: transcriptUpdatedAt aggiornato quando la trascrizione viene sostituita a parità di status=ready.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class OfflineSyncAndDownloadIntegrationTest {

    private static final String GARAGE_TOML = """
            metadata_dir = "/var/lib/garage/meta"
            data_dir = "/var/lib/garage/data"
            db_engine = "sqlite"
            replication_factor = 1
            rpc_bind_addr = "[::]:3901"
            rpc_public_addr = "127.0.0.1:3901"
            rpc_secret = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"

            [s3_api]
            s3_region = "garage"
            api_bind_addr = "[::]:3900"
            root_domain = ".s3.garage.localhost"

            [admin]
            api_bind_addr = "[::]:3903"
            admin_token = "test-admin-token"
            """;

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    )
            .withDatabaseName("ancora_offline14a_test")
            .withUsername("ancora")
            .withPassword("ancora_test_pw");

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> GARAGE = new GenericContainer<>(
            DockerImageName.parse("dxflrs/garage:v1.0.1")
    )
            .withCopyToContainer(Transferable.of(GARAGE_TOML), "/etc/garage.toml")
            .withExposedPorts(3900, 3903)
            .waitingFor(Wait.forListeningPorts(3900, 3903));

    private static String garageAccessKey;
    private static String garageSecretKey;
    private static final String BUCKET = "ancora-offline-bucket";
    private static final String PASSWORD = "PasswordFase14aSicura!";

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        initGarageOnce();
        String s3Endpoint = "http://" + GARAGE.getHost() + ":" + GARAGE.getMappedPort(3900);
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("ancora.storage.endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.public-endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.region", () -> "garage");
        registry.add("ancora.storage.bucket", () -> BUCKET);
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.storage.path-style-access", () -> "true");
    }

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private S3Client s3Client;
    @Autowired
    private StorageProperties storageProperties;
    @Autowired
    private RateLimitService rateLimitService;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private ObjectMapper objectMapper;

    private final HttpClient httpClient = HttpClient.newHttpClient();

    @BeforeEach
    void resetState() {
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM review_logs");
        jdbcTemplate.execute("DELETE FROM cards");
        jdbcTemplate.execute("DELETE FROM highlights");
        jdbcTemplate.execute("DELETE FROM notes");
        jdbcTemplate.execute("DELETE FROM reading_positions");
        jdbcTemplate.execute("DELETE FROM transcript_segments");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F_142_NF_24_NF_03_syncCompositeCursorPaginatesOver200CardsHighlightsNotesAndPositionsWithEqualTimestamps()
            throws Exception {
        SessionAuth alice = createAndLoginVerifiedUser("alice-sync14a@ancora.study");
        SessionAuth bob = createAndLoginVerifiedUser("bob-sync14a@ancora.study");

        DocumentEntity aliceDoc = createReadyDocument(alice.userId(), "Manuale Analisi", "pdf", "pdf", null);
        DocumentEntity bobDoc = createReadyDocument(bob.userId(), "Libro Bob", "pdf", "pdf", null);

        // Crea 230 documenti aggiuntivi per testare anche > 200 reading_positions
        Instant sameTs = Instant.parse("2026-11-20T10:00:00Z");
        Instant laterTs = Instant.parse("2026-11-20T11:00:00Z");

        Set<String> expectedCardIds = new HashSet<>();
        Set<String> expectedHighlightIds = new HashSet<>();
        Set<String> expectedNoteIds = new HashSet<>();
        Set<String> expectedPositionDocIds = new HashSet<>();

        // 450 carte per Alice (250 con lo STESSO updated_at per verificare il cursore composito (updated_at, id))
        for (int i = 0; i < 450; i++) {
            UUID cardId = UUID.randomUUID();
            expectedCardIds.add(cardId.toString());
            Instant ts = i < 250 ? sameTs : laterTs;
            jdbcTemplate.update(
                    """
                    INSERT INTO cards (
                        id, user_id, document_id, type, front, back, locator, due,
                        step, elapsed_days, scheduled_days, reps, lapses, state, created_at, updated_at
                    )
                    VALUES (?, ?, ?, 'qa', ?, ?, '{"kind":"pdf","page":1}'::jsonb, ?, 0, 0, 0, 0, 0, 'new', ?, ?)
                    """,
                    cardId,
                    alice.userId(),
                    aliceDoc.getId(),
                    "Domanda " + i,
                    "Risposta " + i,
                    Timestamp.from(ts),
                    Timestamp.from(ts),
                    Timestamp.from(ts)
            );
        }

        // 260 sottolineature con timestamp identici
        for (int i = 0; i < 260; i++) {
            UUID hlId = UUID.randomUUID();
            expectedHighlightIds.add(hlId.toString());
            jdbcTemplate.update(
                    """
                    INSERT INTO highlights (
                        id, user_id, document_id, color, locator, quote, created_at, updated_at
                    )
                    VALUES (?, ?, ?, 'yellow', '{"kind":"pdf","page":1}'::jsonb, ?, ?, ?)
                    """,
                    hlId,
                    alice.userId(),
                    aliceDoc.getId(),
                    "Citazione " + i,
                    Timestamp.from(sameTs),
                    Timestamp.from(sameTs)
            );
        }

        // 220 note con timestamp identici
        for (int i = 0; i < 220; i++) {
            UUID noteId = UUID.randomUUID();
            expectedNoteIds.add(noteId.toString());
            jdbcTemplate.update(
                    """
                    INSERT INTO notes (id, user_id, document_id, body, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    noteId,
                    alice.userId(),
                    aliceDoc.getId(),
                    "Nota " + i,
                    Timestamp.from(sameTs),
                    Timestamp.from(sameTs)
            );
        }

        // 230 posizioni di lettura (su 230 documenti di Alice) con timestamp identici
        for (int i = 0; i < 230; i++) {
            UUID docId = (i == 0) ? aliceDoc.getId() : createReadyDocument(
                    alice.userId(), "Dispensa " + i, "pdf", "pdf", null
            ).getId();
            expectedPositionDocIds.add(docId.toString());
            jdbcTemplate.update(
                    """
                    INSERT INTO reading_positions (user_id, document_id, locator, progress, updated_at)
                    VALUES (?, ?, '{"kind":"pdf","page":3}'::jsonb, 0.3, ?)
                    """,
                    alice.userId(),
                    docId,
                    Timestamp.from(sameTs)
            );
        }

        // Dati di Bob che non devono mai apparire ad Alice (NF-03)
        UUID bobCardId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO cards (
                    id, user_id, document_id, type, front, back, locator, due,
                    step, elapsed_days, scheduled_days, reps, lapses, state, created_at, updated_at
                )
                VALUES (?, ?, ?, 'qa', 'Bob Q', 'Bob A', '{"kind":"pdf","page":1}'::jsonb, ?, 0, 0, 0, 0, 0, 'new', ?, ?)
                """,
                bobCardId, bob.userId(), bobDoc.getId(),
                Timestamp.from(sameTs), Timestamp.from(sameTs), Timestamp.from(sameTs)
        );

        // Paginazione completa con limit=100
        Set<String> seenCardIds = new HashSet<>();
        Set<String> seenHighlightIds = new HashSet<>();
        Set<String> seenNoteIds = new HashSet<>();
        Set<String> seenPositionDocIds = new HashSet<>();

        String cursor = null;
        String firstServerTime = null;
        int pages = 0;

        while (true) {
            MockHttpServletRequestBuilder req = get("/api/v1/sync").param("limit", "100");
            if (cursor != null) {
                req.param("cursor", cursor);
            }
            MvcResult res = mockMvc.perform(withSession(alice, req))
                    .andExpect(status().isOk())
                    .andReturn();
            JsonNode body = objectMapper.readTree(res.getResponse().getContentAsString());
            pages++;
            assertThat(pages).as("Nessun loop infinito di paginazione").isLessThanOrEqualTo(10);

            String st = body.get("serverTime").asText();
            if (firstServerTime == null) {
                firstServerTime = st;
            } else {
                assertThat(st).isEqualTo(firstServerTime);
            }

            for (JsonNode c : body.get("cards")) {
                assertThat(seenCardIds.add(c.get("id").asText())).as("Zero carte duplicate").isTrue();
            }
            for (JsonNode h : body.get("highlights")) {
                assertThat(seenHighlightIds.add(h.get("id").asText())).as("Zero sottolineature duplicate").isTrue();
            }
            for (JsonNode n : body.get("notes")) {
                assertThat(seenNoteIds.add(n.get("id").asText())).as("Zero note duplicate").isTrue();
            }
            for (JsonNode p : body.get("positions")) {
                assertThat(seenPositionDocIds.add(p.get("documentId").asText())).as("Zero posizioni duplicate").isTrue();
            }

            boolean hasMore = body.get("hasMore").asBoolean();
            if (!hasMore) {
                assertThat(body.has("nextCursor") && !body.get("nextCursor").isNull()).isFalse();
                break;
            }
            cursor = body.get("nextCursor").asText();
            assertThat(cursor).isNotBlank();
        }

        assertThat(pages).isEqualTo(5); // 450 carte / 100 = 5 pagine
        assertThat(seenCardIds).containsExactlyInAnyOrderElementsOf(expectedCardIds);
        assertThat(seenHighlightIds).containsExactlyInAnyOrderElementsOf(expectedHighlightIds);
        assertThat(seenNoteIds).containsExactlyInAnyOrderElementsOf(expectedNoteIds);
        assertThat(seenPositionDocIds).containsExactlyInAnyOrderElementsOf(expectedPositionDocIds);
        assertThat(seenCardIds).doesNotContain(bobCardId.toString());

        // Pull incrementale successivo senza novità: < 1 KB (NF-24)
        MvcResult emptyRes = mockMvc.perform(withSession(alice, get("/api/v1/sync").param("since", firstServerTime)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(false))
                .andExpect(jsonPath("$.cards").isEmpty())
                .andExpect(jsonPath("$.highlights").isEmpty())
                .andExpect(jsonPath("$.notes").isEmpty())
                .andExpect(jsonPath("$.positions").isEmpty())
                .andReturn();
        assertThat(emptyRes.getResponse().getContentAsByteArray().length).isLessThan(1024);

        // Cursore malformato -> 400 invalid-sync-cursor
        mockMvc.perform(withSession(alice, get("/api/v1/sync").param("cursor", "!!!non-valido!!!")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-sync-cursor"));

        // Isolamento multiutente: Bob vede solo la sua carta
        MvcResult bobRes = mockMvc.perform(withSession(bob, get("/api/v1/sync")))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode bobBody = objectMapper.readTree(bobRes.getResponse().getContentAsString());
        assertThat(bobBody.get("cards")).hasSize(1);
        assertThat(bobBody.get("cards").get(0).get("id").asText()).isEqualTo(bobCardId.toString());
        assertThat(bobBody.get("highlights")).isEmpty();
        assertThat(bobBody.get("positions")).isEmpty();
    }

    @Test
    void F_140_F_143_F_70_NF_05_signedMetadataIntentOfflineGarageEtagIfMatchAndTranscriptUpdatedAt()
            throws Exception {
        SessionAuth alice = createAndLoginVerifiedUser("alice-offline-dl@ancora.study");
        SessionAuth bob = createAndLoginVerifiedUser("bob-offline-dl@ancora.study");

        // 1. Documento PDF su Garage reale
        DocumentEntity pdf = createReadyDocument(alice.userId(), "Dispensa Fisica", "pdf", "pdf", null);
        String pdfKey = "users/" + alice.userId() + "/documents/" + pdf.getId() + "/render.pdf";
        byte[] pdfV1 = "PDF-VERSIONE-1-".repeat(200).getBytes(StandardCharsets.UTF_8);
        s3Client.putObject(
                PutObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(pdfKey)
                        .contentType("application/pdf")
                        .build(),
                RequestBody.fromBytes(pdfV1)
        );
        pdf.setRenderKey(pdfKey);
        pdf.setOriginalKey(pdfKey);
        pdf.setSizeBytes(pdfV1.length);
        pdf.setLastOpenedAt(null);
        documentRepository.save(pdf);

        // intent=offline restituisce sizeBytes ed etag SENZA modificare last_opened_at
        MvcResult offlineUrlRes = mockMvc.perform(withSession(alice,
                        get("/api/v1/documents/{id}/content-url", pdf.getId()).param("intent", "offline")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sizeBytes").value(pdfV1.length))
                .andExpect(jsonPath("$.etag").isNotEmpty())
                .andReturn();
        JsonNode offlineUrlJson = objectMapper.readTree(offlineUrlRes.getResponse().getContentAsString());
        String signedUrlV1 = offlineUrlJson.get("url").asText();
        String etagV1 = offlineUrlJson.get("etag").asText();
        assertThat(documentRepository.findById(pdf.getId()).orElseThrow().getLastOpenedAt()).isNull();

        // Spike reale Garage v1.0.1: Range + If-Match su versione coerente -> 206 + stesso ETag
        HttpResponse<byte[]> chunk1 = httpClient.send(
                HttpRequest.newBuilder(URI.create(signedUrlV1))
                        .header("Range", "bytes=0-99")
                        .header("If-Match", etagV1)
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(chunk1.statusCode()).isEqualTo(206);
        assertThat(chunk1.body()).hasSize(100);
        String chunk1Etag = chunk1.headers().firstValue("etag").orElse("");
        assertThat(chunk1Etag).isEqualTo(etagV1);

        // Simula OCR che sovrascrive la stessa chiave su Garage durante il download a blocchi
        byte[] pdfV2 = "PDF-VERSIONE-2-DOPO-OCR-".repeat(220).getBytes(StandardCharsets.UTF_8);
        s3Client.putObject(
                PutObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(pdfKey)
                        .contentType("application/pdf")
                        .build(),
                RequestBody.fromBytes(pdfV2)
        );

        HttpResponse<byte[]> chunk2AfterOcr = httpClient.send(
                HttpRequest.newBuilder(URI.create(signedUrlV1))
                        .header("Range", "bytes=100-199")
                        .header("If-Match", etagV1)
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        // Spike Garage v1.0.1 verificato (ADR 0006): Garage risponde 206 con il nuovo ETag (non 412);
        // il client controlla sia 412 sia il cambio di ETag ad ogni blocco.
        String chunk2Etag = chunk2AfterOcr.headers().firstValue("etag").orElse("");
        assertThat(chunk2AfterOcr.statusCode() == 412 || !etagV1.equals(chunk2Etag))
                .as("Garage deve segnalare il cambio file con 412 oppure con ETag diverso (status=%d, etag=%s)",
                        chunk2AfterOcr.statusCode(), chunk2Etag)
                .isTrue();

        // Senza intent=offline last_opened_at viene aggiornato normalmente
        mockMvc.perform(withSession(alice, get("/api/v1/documents/{id}/content-url", pdf.getId())))
                .andExpect(status().isOk());
        assertThat(documentRepository.findById(pdf.getId()).orElseThrow().getLastOpenedAt()).isNotNull();

        // 2. Media caricato con audio Opus + video 480p su Garage
        DocumentEntity media = createReadyDocument(alice.userId(), "Lezione 01", "mp4", "media", "upload");
        String audioKey = "users/" + alice.userId() + "/documents/" + media.getId() + "/audio.opus";
        String lowKey = "users/" + alice.userId() + "/documents/" + media.getId() + "/video-480p.mp4";
        byte[] audioBytes = "OggS-fake-opus-payload-".repeat(50).getBytes(StandardCharsets.UTF_8);
        byte[] lowBytes = "ftypmp42-fake-480p-payload-".repeat(80).getBytes(StandardCharsets.UTF_8);
        s3Client.putObject(
                PutObjectRequest.builder().bucket(storageProperties.bucket()).key(audioKey).contentType("audio/ogg").build(),
                RequestBody.fromBytes(audioBytes)
        );
        s3Client.putObject(
                PutObjectRequest.builder().bucket(storageProperties.bucket()).key(lowKey).contentType("video/mp4").build(),
                RequestBody.fromBytes(lowBytes)
        );
        media.setAudioKey(audioKey);
        media.setVideoLowKey(lowKey);
        media.setOriginalKey(lowKey);
        media.setDurationMs(180_000L);
        media.setLastOpenedAt(null);
        documentRepository.save(media);

        mockMvc.perform(withSession(alice, get("/api/v1/media/{id}/content", media.getId())
                        .param("variant", "audio")
                        .param("redirect", "false")
                        .param("intent", "offline")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resolvedVariant").value("audio"))
                .andExpect(jsonPath("$.sizeBytes").value(audioBytes.length))
                .andExpect(jsonPath("$.etag").isNotEmpty());
        assertThat(documentRepository.findById(media.getId()).orElseThrow().getLastOpenedAt()).isNull();

        mockMvc.perform(withSession(alice, get("/api/v1/media/{id}/content", media.getId())
                        .param("variant", "low")
                        .param("redirect", "false")
                        .param("intent", "offline")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resolvedVariant").value("low"))
                .andExpect(jsonPath("$.sizeBytes").value(lowBytes.length))
                .andExpect(jsonPath("$.etag").isNotEmpty());
        assertThat(documentRepository.findById(media.getId()).orElseThrow().getLastOpenedAt()).isNull();

        // 3. YouTube sempre rifiutato 400 (F-70) e utente B sempre 404 (NF-03)
        DocumentEntity yt = createReadyDocument(alice.userId(), "Video YT", "youtube", "media", "youtube");
        yt.setYoutubeVideoId("dQw4w9WgXcQ");
        documentRepository.save(yt);

        mockMvc.perform(withSession(alice, get("/api/v1/media/{id}/content", yt.getId())
                        .param("variant", "audio")
                        .param("redirect", "false")
                        .param("intent", "offline")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("youtube-embedded-only"));

        mockMvc.perform(withSession(bob, get("/api/v1/documents/{id}/content-url", pdf.getId())
                        .param("intent", "offline")))
                .andExpect(status().isNotFound());
        mockMvc.perform(withSession(bob, get("/api/v1/media/{id}/content", media.getId())
                        .param("variant", "audio")
                        .param("redirect", "false")
                        .param("intent", "offline")))
                .andExpect(status().isNotFound());

        // 4. transcriptUpdatedAt cambia quando la trascrizione viene sostituita (F-143)
        mockMvc.perform(withSession(alice, post("/api/v1/media/{id}/transcript", media.getId())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "format", "pasted",
                                "content", "00:00 Prima versione della trascrizione."
                        )))))
                .andExpect(status().isOk());

        MvcResult docRes1 = mockMvc.perform(withSession(alice, get("/api/v1/documents/{id}", media.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptUpdatedAt").isNotEmpty())
                .andReturn();
        Instant ts1 = Instant.parse(
                objectMapper.readTree(docRes1.getResponse().getContentAsString()).get("transcriptUpdatedAt").asText()
        );

        Thread.sleep(25);

        mockMvc.perform(withSession(alice, post("/api/v1/media/{id}/transcript", media.getId())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "format", "pasted",
                                "content", "00:00 Seconda versione aggiornata della trascrizione."
                        )))))
                .andExpect(status().isOk());

        MvcResult docRes2 = mockMvc.perform(withSession(alice, get("/api/v1/documents/{id}", media.getId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andReturn();
        Instant ts2 = Instant.parse(
                objectMapper.readTree(docRes2.getResponse().getContentAsString()).get("transcriptUpdatedAt").asText()
        );
        assertThat(ts2).isAfter(ts1);

        // Presente anche nell'elenco libreria
        MvcResult listRes = mockMvc.perform(withSession(alice, get("/api/v1/documents").param("category", "media")))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode items = objectMapper.readTree(listRes.getResponse().getContentAsString()).get("items");
        JsonNode listedMedia = null;
        for (JsonNode it : items) {
            if (media.getId().toString().equals(it.get("id").asText())) {
                listedMedia = it;
            }
        }
        assertThat(listedMedia).isNotNull();
        assertThat(Instant.parse(listedMedia.get("transcriptUpdatedAt").asText())).isEqualTo(ts2);
    }

    private DocumentEntity createReadyDocument(
            UUID userId,
            String title,
            String format,
            String renderKind,
            String mediaSource
    ) {
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore Test");
        doc.setLanguage("it");
        doc.setSearchConfig("italian");
        doc.setOriginalFormat(format);
        doc.setRenderKind(renderKind);
        doc.setMediaSource(mediaSource);
        doc.setStatus("ready");
        doc.setSizeBytes(1024L);
        doc.setRenderVersion(1);
        doc.setCreatedAt(Instant.now());
        doc.setUpdatedAt(Instant.now());
        return documentRepository.save(doc);
    }

    private SessionAuth createAndLoginVerifiedUser(String email) throws Exception {
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setEmailVerifiedAt(Instant.now());
        user.setAgeConfirmedAt(Instant.now());
        user.setTermsAcceptedAt(Instant.now());
        user.setLocale("it");
        user.setRole("user");
        user.setStatus("active");
        user.setPlan("free");
        user.setCreatedAt(Instant.now());
        user.setUpdatedAt(Instant.now());
        user.setLastActiveAt(Instant.now());
        userRepository.save(user);

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie csrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");

        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(csrfCookie)
                        .header("X-XSRF-TOKEN", csrfCookie.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", PASSWORD
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        Cookie activeCsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        if (activeCsrf == null) {
            activeCsrf = csrfCookie;
        }
        return new SessionAuth(user.getId(), sessionCookie, activeCsrf);
    }

    private static MockHttpServletRequestBuilder withSession(SessionAuth s, MockHttpServletRequestBuilder b) {
        return b.cookie(s.sessionCookie(), s.csrfCookie()).header("X-XSRF-TOKEN", s.csrfCookie().getValue());
    }

    private static synchronized void initGarageOnce() {
        if (garageAccessKey != null) {
            return;
        }
        try {
            String nodeId = null;
            Pattern nodePattern = Pattern.compile("(?m)^([0-9a-f]{16})\\b");
            for (int attempt = 0; attempt < 20 && nodeId == null; attempt++) {
                ExecResult statusRes = GARAGE.execInContainer("/garage", "status");
                Matcher m = nodePattern.matcher(statusRes.getStdout());
                if (m.find()) {
                    nodeId = m.group(1);
                } else {
                    Thread.sleep(250);
                }
            }
            if (nodeId == null) {
                throw new IllegalStateException("Node ID Garage non trovato");
            }

            execGarage("/garage", "layout", "assign", "-z", "eu1", "-c", "1G", nodeId);
            execGarage("/garage", "layout", "apply", "--version", "1");
            execGarage("/garage", "bucket", "create", BUCKET);
            String keyOut = execGarage("/garage", "key", "create", "offline-test-key");
            execGarage("/garage", "bucket", "allow", "--read", "--write", "--owner", BUCKET, "--key", "offline-test-key");

            garageAccessKey = extractRegex(keyOut, "Key ID:\\s+(\\S+)");
            garageSecretKey = extractRegex(keyOut, "Secret key:\\s+(\\S+)");
        } catch (Exception ex) {
            throw new IllegalStateException("Inizializzazione Garage S3 fallita", ex);
        }
    }

    private static String execGarage(String... cmd) throws Exception {
        ExecResult res = GARAGE.execInContainer(cmd);
        if (res.getExitCode() != 0) {
            throw new IllegalStateException("Errore Garage " + Arrays.toString(cmd) + ": " + res.getStderr());
        }
        return res.getStdout();
    }

    private static String extractRegex(String text, String pattern) {
        Matcher m = Pattern.compile(pattern).matcher(text);
        if (!m.find()) {
            throw new IllegalStateException("Pattern non trovato: " + pattern);
        }
        return m.group(1);
    }

    private record SessionAuth(UUID userId, Cookie sessionCookie, Cookie csrfCookie) {
    }
}
