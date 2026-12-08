package study.ancora.media;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.WireMock;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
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
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.projects.ProjectRetrievalService;

/**
 * Test d'integrazione end-to-end della Fase 18 — Importazione Playlist YouTube,
 * Raggruppamento nei Progetti, Sottotitoli Multipli, Protezione Studio AI e Pulizia Opzionale
 * (F-180..F-184, F-05, F-93, F-110, NF-12, NF-46).
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
@ExtendWith(OutputCaptureExtension.class)
class YouTubePlaylistIntegrationTest {

    private static final String TEST_YT_API_KEY = "AIzaSyTestPlaylistSecretKey9876543210abcd";
    private static final String PRO_MASTER_OPENAI_KEY = "sk-proj-MasterServerKeyFase18Playlist1234";
    private static final String USER_PASS = "PasswordFase18Sicura!";
    private static final String S3_BUCKET = "ancora-playlist-bucket";
    private static final String TINY_PNG_DATA_URL =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

    private static final String GARAGE_TOML = """
            metadata_dir = "/var/lib/garage/meta"
            data_dir = "/var/lib/garage/data"
            db_engine = "sqlite"
            replication_factor = 1
            rpc_bind_addr = "[::]:3901"
            rpc_public_addr = "127.0.0.1:3901"
            rpc_secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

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
            .withDatabaseName("ancora_playlist_test")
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

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());

    private static String garageAccessKey;
    private static String garageSecretKey;

    static {
        WIREMOCK.start();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        initGarageOnce();
        String s3Endpoint = "http://" + GARAGE.getHost() + ":" + GARAGE.getMappedPort(3900);
        String wm = "http://127.0.0.1:" + WIREMOCK.port();

        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("ancora.storage.endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.public-endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.region", () -> "garage");
        registry.add("ancora.storage.bucket", () -> S3_BUCKET);
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.storage.path-style-access", () -> "true");
        registry.add("ancora.media.youtube-api-base-url", () -> wm + "/youtube/v3");
        registry.add("ancora.media.youtube-api-key", () -> TEST_YT_API_KEY);
        registry.add("ancora.media.youtube-oembed-url", () -> wm + "/oembed");
        registry.add("ancora.google.client-id", () -> "test-playlist-google-client-id");
        registry.add("ancora.google.client-secret", () -> "test-playlist-google-client-secret");
        registry.add("ancora.google.token-url", () -> wm + "/oauth2/token");
        registry.add("ancora.ai.openai-base-url", () -> wm + "/openai/v1");
        registry.add("ancora.ai.openrouter-base-url", () -> wm + "/openai/v1");
        registry.add("ancora.billing.pro-ai.openai-api-key", () -> PRO_MASTER_OPENAI_KEY);
        registry.add("ancora.billing.pro-ai.openrouter-api-key", () -> "sk-or-v1-MasterFase18OpenRouterKey123456");
        registry.add("ancora.ratelimit.upload-capacity", () -> "200");
        registry.add("ancora.ratelimit.ai-capacity", () -> "200");
    }

    @AfterAll
    static void tearDownWireMock() {
        WIREMOCK.stop();
    }

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private RateLimitService rateLimitService;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private S3Client s3Client;
    @Autowired
    private YouTubeIntegrationService youTubeIntegrationService;
    @Autowired
    private ProjectRetrievalService projectRetrievalService;
    @Autowired
    private BillingEntitlementService entitlementService;
    @Autowired
    private EncryptionService encryptionService;

    @BeforeEach
    void resetState() {
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
        youTubeIntegrationService.clearPlaylistCache();
        jdbcTemplate.execute("DELETE FROM ai_requests");
        jdbcTemplate.execute("DELETE FROM pro_ai_credit_cycles");
        jdbcTemplate.execute("DELETE FROM study_artifacts");
        jdbcTemplate.execute("DELETE FROM study_projects");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM tags");
        jdbcTemplate.execute("DELETE FROM users");
        purgeAllS3Objects();
    }

    @Test
    void F_180_NF_12_previewPublicAndUnlistedPlaylistsWithoutDbOrS3WritesRejectsPrivateSpecialAndQuota(
            CapturedOutput output
    ) throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("preview-fase18@ancora.study");

        // 1. Playlist pubblica con 1 video duplicato + 1 video privato/rimosso scartato in videos.list
        stubYouTubePlaylist(
                "PLpubCourse0001",
                "Analisi Matematica 1",
                "public",
                List.of("vidPub00001", "vidPub00001", "vidPub00002", "vidGone0003"),
                List.of(
                        new VideoStub("vidPub00001", "Lezione 1 - Limiti", "Prof Rossi", "PT45M0S", "public"),
                        new VideoStub("vidPub00002", "Lezione 2 - Derivate", "Prof Rossi", "PT50M30S", "unlisted"),
                        new VideoStub("vidGone0003", "Privato", "Prof Rossi", "PT10M0S", "private")
                )
        );

        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/playlist?list=PLpubCourse0001"}
                                """)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.playlistId").value("PLpubCourse0001"))
                .andExpect(jsonPath("$.title").value("Analisi Matematica 1"))
                .andExpect(jsonPath("$.privacyStatus").value("public"))
                .andExpect(jsonPath("$.availableCount").value(2))
                .andExpect(jsonPath("$.skippedUnavailableCount").value(1))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].videoId").value("vidPub00001"))
                .andExpect(jsonPath("$.items[1].videoId").value("vidPub00002"));

        // Zero scritture DB e zero oggetti S3 durante preview!
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM documents", Integer.class)).isZero();
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM study_projects", Integer.class)).isZero();
        assertThat(listAllS3Keys()).isEmpty();

        // 2. Playlist non in lista (unlisted) -> 200 OK
        stubYouTubePlaylist(
                "PLunlisted0002",
                "Seminario Riservato",
                "unlisted",
                List.of("vidUnl00001"),
                List.of(new VideoStub("vidUnl00001", "Seminario Parte 1", "Lab", "PT30M0S", "unlisted"))
        );

        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/playlist?list=PLunlisted0002"}
                                """)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.privacyStatus").value("unlisted"))
                .andExpect(jsonPath("$.availableCount").value(1));

        // 3. Playlist privata -> 404
        stubYouTubePlaylist(
                "PLprivate00003",
                "Privata",
                "private",
                List.of(),
                List.of()
        );
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/playlist?list=PLprivate00003"}
                                """)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("playlist-private-or-not-found"));

        // 4. Liste speciali (WL, RD*) -> 400
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/playlist?list=WL"}
                                """)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("unsupported-youtube-playlist"));

        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ"}
                                """)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("unsupported-youtube-playlist"));

        // 5. Quota YouTube esaurita (403 quotaExceeded) -> 503 youtube-quota-exceeded
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/playlists"))
                .withQueryParam("id", equalTo("PLquotaHit0004"))
                .willReturn(aResponse()
                        .withStatus(403)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"error":{"code":403,"errors":[{"reason":"quotaExceeded"}]}}
                                """)));

        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/playlist?list=PLquotaHit0004"}
                                """)))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("youtube-quota-exceeded"));

        // NF-12: nessuna chiave Google API nei log
        assertThat(output.getAll()).doesNotContain(TEST_YT_API_KEY);
        assertThat(output.getAll()).doesNotContain("AIzaSy");
    }

    @Test
    void F_180_F_181_importGuardsCacheDeduplicationStandaloneTagAndConcurrency(CapturedOutput output) throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("import-fase18@ancora.study");

        // Prepara 18 video nella playlist
        List<String> ids18 = new ArrayList<>();
        List<VideoStub> stubs18 = new ArrayList<>();
        for (int i = 1; i <= 18; i++) {
            String vid = String.format("vidPl%06d", i);
            ids18.add(vid);
            stubs18.add(new VideoStub(vid, "Lezione " + i + " - Fisica", "Canale Fisica", "PT20M0S", "public"));
        }
        stubYouTubePlaylist("PLfisica000018", "Corso di Fisica Generale", "public", ids18, stubs18);

        // 1. > 15 video senza confirmLargeImport -> 400
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLfisica000018",
                                "selectedVideoIds", ids18,
                                "confirmLargeImport", false
                        )))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("playlist-confirmation-required"));

        // 2. > 100 video -> 400
        List<String> ids101 = new ArrayList<>();
        for (int i = 1; i <= 101; i++) {
            ids101.add(String.format("vidOv%06d", i));
        }
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLfisica000018",
                                "selectedVideoIds", ids101,
                                "confirmLargeImport", true
                        )))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("validation-error"));

        // 3. Pre-esistente video standalone in Libreria con proprio #tag + video oscurato (hidden_at != null, F-93)
        UUID standaloneDocId = insertYouTubeDoc(auth.userId(), "vidPl000001", "Video Standalone Esistente", false);
        UUID favTagId = UUID.randomUUID();
        Timestamp nowTs = Timestamp.from(Instant.now());
        jdbcTemplate.update(
                "INSERT INTO tags (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                favTagId, auth.userId(), "Preferiti", nowTs, nowTs
        );
        jdbcTemplate.update(
                "INSERT INTO document_tags (document_id, tag_id) VALUES (?, ?)",
                standaloneDocId, favTagId
        );
        insertYouTubeDoc(auth.userId(), "vidPl000002", "Video Oscurato DMCA", true);

        // Preview + Import condividono la cache da 5 min (1 sola GET /youtube/v3/playlists)
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"url":"https://www.youtube.com/playlist?list=PLfisica000018"}
                                """)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alreadyInLibraryCount").value(1));

        List<String> firstBatch = ids18.subList(0, 4); // vid1 (standalone), vid2 (hidden), vid3 (new), vid4 (new)
        MvcResult importRes = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLfisica000018",
                                "selectedVideoIds", firstBatch,
                                "createProject", true,
                                "projectTitle", "Fisica 1"
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.createdCount").value(2))
                .andExpect(jsonPath("$.reusedCount").value(1))
                .andExpect(jsonPath("$.skippedUnavailableCount").value(1))
                .andExpect(jsonPath("$.project.youtubePlaylistId").value("PLfisica000018"))
                .andExpect(jsonPath("$.project.groupedSourceCount").value(2))
                .andReturn();

        WIREMOCK.verify(1, getRequestedFor(urlPathEqualTo("/youtube/v3/playlists")));

        UUID projectId = UUID.fromString(
                objectMapper.readTree(importRes.getResponse().getContentAsString()).path("project").path("id").asText()
        );

        // Il video preesistente standalone mantiene grouped_in_project = FALSE e conserva il tag #Preferiti
        Boolean standaloneGrouped = jdbcTemplate.queryForObject(
                "SELECT grouped_in_project FROM study_project_sources WHERE project_id = ? AND document_id = ?",
                Boolean.class, projectId, standaloneDocId
        );
        assertThat(standaloneGrouped).isFalse();
        Integer favTagCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_tags WHERE document_id = ? AND tag_id = ?",
                Integer.class, standaloneDocId, favTagId
        );
        assertThat(favTagCount).isEqualTo(1);

        // 4. Re-import incrementale nello stesso progetto (vid3 già presente + vid5 nuovo) -> 0 duplicati
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLfisica000018",
                                "selectedVideoIds", List.of("vidPl000003", "vidPl000005"),
                                "targetProjectId", projectId.toString()
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.createdCount").value(1))
                .andExpect(jsonPath("$.reusedCount").value(1))
                .andExpect(jsonPath("$.project.sourceCount").value(4));

        // 5. Unione > 200 sorgenti su progetto esistente -> 400 project-sources-limit-exceeded
        UUID hugeProjId = UUID.randomUUID();
        jdbcTemplate.update(
                "INSERT INTO study_projects (id, user_id, title, color, created_at, updated_at) VALUES (?, ?, ?, 'ink', ?, ?)",
                hugeProjId, auth.userId(), "Progetto Pieno", nowTs, nowTs
        );
        for (int k = 0; k < 199; k++) {
            UUID dId = insertYouTubeDoc(auth.userId(), String.format("vidEx%06d", k), "Doc " + k, false);
            jdbcTemplate.update(
                    "INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at) VALUES (?, ?, ?, TRUE, FALSE, ?)",
                    hugeProjId, dId, k, nowTs
            );
        }
        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLfisica000018",
                                "selectedVideoIds", List.of("vidPl000006", "vidPl000007"),
                                "targetProjectId", hugeProjId.toString()
                        )))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("project-sources-limit-exceeded"));

        // 6. Import standalone in Libreria da playlist con titolo > 80 char (tag automatico troncato a 80, riuso case-insensitive senza 409)
        String longPlaylistTitle =
                "Corso Universitario Molto Lungo Di Fisica Quantistica Applicata Ai Sistemi Complessi 2026 Extra";
        stubYouTubePlaylist(
                "PLlongTag00001",
                longPlaylistTitle,
                "public",
                List.of("vidTg000001", "vidTg000002"),
                List.of(
                        new VideoStub("vidTg000001", "Lezione Quantistica 1", "Canale Fisica", "PT20M0S", "public"),
                        new VideoStub("vidTg000002", "Lezione Quantistica 2", "Canale Fisica", "PT20M0S", "public")
                )
        );
        MvcResult tagImport1 = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLlongTag00001",
                                "selectedVideoIds", List.of("vidTg000001"),
                                "createProject", false
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.project").doesNotExist())
                .andExpect(jsonPath("$.appliedTag.name").isNotEmpty())
                .andReturn();
        String savedTagName = objectMapper.readTree(tagImport1.getResponse().getContentAsString())
                .path("appliedTag").path("name").asText();
        assertThat(savedTagName.length()).isEqualTo(80);

        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLlongTag00001",
                                "selectedVideoIds", List.of("vidTg000002"),
                                "createProject", false,
                                "autoTagName", savedTagName.toLowerCase()
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.appliedTag.name").value(savedTagName));

        // 7. Concorrenza: 2 thread in parallelo sugli stessi 3 nuovi video -> 0 duplicati DB e 0 copertine S3 orfane
        List<String> raceIds = List.of("vidPl000010", "vidPl000011", "vidPl000012");
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (int t = 0; t < 2; t++) {
                final int idx = t;
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await(5, TimeUnit.SECONDS);
                    return mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(objectMapper.writeValueAsString(Map.of(
                                            "url", "https://www.youtube.com/playlist?list=PLfisica000018",
                                            "selectedVideoIds", raceIds,
                                            "createProject", true,
                                            "projectTitle", "Race " + idx
                                    )))))
                            .andReturn()
                            .getResponse()
                            .getStatus();
                }));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            for (Future<Integer> f : futures) {
                assertThat(f.get(30, TimeUnit.SECONDS)).isEqualTo(201);
            }
        } finally {
            pool.shutdownNow();
        }

        for (String vid : raceIds) {
            Integer count = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM documents WHERE user_id = ? AND youtube_video_id = ?",
                    Integer.class, auth.userId(), vid
            );
            assertThat(count).isEqualTo(1);
        }
        int committedCovers = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM documents WHERE user_id = ? AND cover_key IS NOT NULL",
                Integer.class, auth.userId()
        );
        assertThat(listAllS3Keys()).hasSize(committedCovers);
        assertThat(output.getAll()).doesNotContain(TEST_YT_API_KEY);
    }

    @Test
    void F_181_F_184_F_05_libraryHidesGroupedVideosFiltersRevealThemAndOptInDeletePreservesStudyData()
            throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("grouped-delete@ancora.study");

        UUID standaloneDocId = insertYouTubeDoc(auth.userId(), "vidSolo0001", "Lezione Autonoma", false);

        List<String> plIds = List.of(
                "vidSolo0001", // standalone preesistente -> grouped = FALSE
                "vidGrp00001", // untouched -> DELETED
                "vidGrp00002", // only soft-deleted highlight -> DELETED
                "vidGrp00003", // active highlight -> KEPT
                "vidGrp00004", // active note -> KEPT
                "vidGrp00005", // active card -> KEPT
                "vidGrp00006", // single-doc study_artifact -> KEPT
                "vidGrp00007"  // also in Project B -> KEPT
        );
        List<VideoStub> stubs = plIds.stream()
                .map(id -> new VideoStub(id, "Episodio " + id, "Prof Verdi", "PT15M0S", "public"))
                .toList();
        stubYouTubePlaylist("PLdeleteTest01", "Corso Storia Moderna", "public", plIds, stubs);

        MvcResult importRes = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLdeleteTest01",
                                "selectedVideoIds", plIds,
                                "createProject", true,
                                "projectTitle", "Storia Moderna"
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.project.groupedSourceCount").value(7))
                .andReturn();

        JsonNode importJson = objectMapper.readTree(importRes.getResponse().getContentAsString());
        UUID projectA = UUID.fromString(importJson.path("project").path("id").asText());
        Map<String, UUID> docIdByVid = new LinkedHashMap<>();
        for (JsonNode d : importJson.path("documents")) {
            docIdByVid.put(d.path("youtubeVideoId").asText(), UUID.fromString(d.path("id").asText()));
        }

        // Default GET /api/v1/documents mostra solo lo standalone (nasconde i 7 raggruppati)
        mockMvc.perform(withSession(auth, get("/api/v1/documents")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].id").value(standaloneDocId.toString()));

        // includeGrouped=true, q=, category=media, format=youtube mostrano tutti gli 8 video
        mockMvc.perform(withSession(auth, get("/api/v1/documents").param("includeGrouped", "true")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(8));

        mockMvc.perform(withSession(auth, get("/api/v1/documents").param("q", "vidGrp00003")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1));

        mockMvc.perform(withSession(auth, get("/api/v1/documents").param("category", "media")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(8));

        mockMvc.perform(withSession(auth, get("/api/v1/documents").param("format", "youtube")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(8));

        // PUT /api/v1/projects/{id}/sources preserva grouped_in_project = TRUE
        List<String> reordered = new ArrayList<>(docIdByVid.values().stream().map(UUID::toString).toList());
        String first = reordered.removeFirst();
        reordered.add(first);
        mockMvc.perform(withSession(auth, put("/api/v1/projects/" + projectA + "/sources")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("documentIds", reordered)))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupedSourceCount").value(7));

        // Verifica export GDPR (F-05) include youtubePlaylistId e groupedDocumentIds
        MvcResult exportRes = mockMvc.perform(withSession(auth, post("/api/v1/me/export")))
                .andExpect(status().isOk())
                .andReturn();
        String projectsJson = readZipEntry(exportRes.getResponse().getContentAsByteArray(), "projects.json");
        assertThat(projectsJson).contains("PLdeleteTest01");
        assertThat(projectsJson).contains("groupedDocumentIds");
        assertThat(projectsJson).contains(docIdByVid.get("vidGrp00001").toString());

        // Popola dati di studio sui casi v2..v7
        Timestamp nowTs = Timestamp.from(Instant.now());
        // v2: solo highlight soft-deleted
        jdbcTemplate.update(
                """
                INSERT INTO highlights (id, user_id, document_id, color, quote, locator, created_at, updated_at, deleted_at)
                VALUES (?, ?, ?, 'yellow', 'Cancellata', '{}'::jsonb, ?, ?, ?)
                """,
                UUID.randomUUID(), auth.userId(), docIdByVid.get("vidGrp00002"), nowTs, nowTs, nowTs
        );
        // v3: active highlight
        jdbcTemplate.update(
                """
                INSERT INTO highlights (id, user_id, document_id, color, quote, locator, created_at, updated_at)
                VALUES (?, ?, ?, 'yellow', 'Importante', '{}'::jsonb, ?, ?)
                """,
                UUID.randomUUID(), auth.userId(), docIdByVid.get("vidGrp00003"), nowTs, nowTs
        );
        // v4: active note
        jdbcTemplate.update(
                """
                INSERT INTO notes (id, user_id, document_id, body, created_at, updated_at)
                VALUES (?, ?, ?, 'Nota di studio', ?, ?)
                """,
                UUID.randomUUID(), auth.userId(), docIdByVid.get("vidGrp00004"), nowTs, nowTs
        );
        // v5: active card
        jdbcTemplate.update(
                """
                INSERT INTO cards (id, user_id, document_id, type, front, back, due, created_at, updated_at)
                VALUES (?, ?, ?, 'qa', 'Domanda', 'Risposta', ?, ?, ?)
                """,
                UUID.randomUUID(), auth.userId(), docIdByVid.get("vidGrp00005"), nowTs, nowTs, nowTs
        );
        // v6: single-doc study_artifact
        jdbcTemplate.update(
                """
                INSERT INTO study_artifacts (
                    id, user_id, document_id, project_id, kind, title, range_mode, range_label,
                    payload, provider, model, created_at, updated_at
                )
                VALUES (?, ?, ?, NULL, 'summary', 'Riassunto singolo', 'chapter', 'Cap 1', '{}'::jsonb, 'openai', 'gpt-4o-mini', ?, ?)
                """,
                UUID.randomUUID(), auth.userId(), docIdByVid.get("vidGrp00006"), nowTs, nowTs
        );
        // v7: anche nel Progetto B
        UUID projectB = UUID.randomUUID();
        jdbcTemplate.update(
                "INSERT INTO study_projects (id, user_id, title, color, created_at, updated_at) VALUES (?, ?, 'Progetto B', 'green', ?, ?)",
                projectB, auth.userId(), nowTs, nowTs
        );
        jdbcTemplate.update(
                "INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at) VALUES (?, ?, 0, TRUE, TRUE, ?)",
                projectB, docIdByVid.get("vidGrp00007"), nowTs
        );

        String coverV1 = jdbcTemplate.queryForObject(
                "SELECT cover_key FROM documents WHERE id = ?", String.class, docIdByVid.get("vidGrp00001")
        );
        String coverV2 = jdbcTemplate.queryForObject(
                "SELECT cover_key FROM documents WHERE id = ?", String.class, docIdByVid.get("vidGrp00002")
        );
        assertThat(coverV1).isNotBlank();
        assertThat(coverV2).isNotBlank();

        // Prima: delete default su un progetto con un video raggruppato NON elimina il video (F-110)
        UUID keepProj = UUID.randomUUID();
        UUID keepDoc = insertYouTubeDoc(auth.userId(), "vidKeepDef1", "Da Tenere Default", false);
        jdbcTemplate.update(
                "INSERT INTO study_projects (id, user_id, title, color, created_at, updated_at) VALUES (?, ?, 'Progetto Default', 'blue', ?, ?)",
                keepProj, auth.userId(), nowTs, nowTs
        );
        jdbcTemplate.update(
                "INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at) VALUES (?, ?, 0, TRUE, TRUE, ?)",
                keepProj, keepDoc, nowTs
        );
        mockMvc.perform(withSession(auth, delete("/api/v1/projects/" + keepProj)))
                .andExpect(status().isNoContent());
        assertThat(documentExists(keepDoc)).isTrue();

        // Ora: delete opt-in su Project A -> elimina SOLO v1 e v2 (DB + Garage S3) e preserva tutto il resto!
        mockMvc.perform(withSession(auth, delete("/api/v1/projects/" + projectA)
                        .param("deleteGroupedVideosWithoutStudyData", "true")))
                .andExpect(status().isNoContent());

        assertThat(documentExists(docIdByVid.get("vidGrp00001"))).isFalse();
        assertThat(documentExists(docIdByVid.get("vidGrp00002"))).isFalse();
        assertS3ObjectMissing(coverV1);
        assertS3ObjectMissing(coverV2);

        assertThat(documentExists(standaloneDocId)).isTrue();
        assertThat(documentExists(docIdByVid.get("vidGrp00003"))).isTrue();
        assertThat(documentExists(docIdByVid.get("vidGrp00004"))).isTrue();
        assertThat(documentExists(docIdByVid.get("vidGrp00005"))).isTrue();
        assertThat(documentExists(docIdByVid.get("vidGrp00006"))).isTrue();
        assertThat(documentExists(docIdByVid.get("vidGrp00007"))).isTrue();
    }

    @Test
    void F_182_F_183_NF_46_projectRetrievalProtectsUntranscribedVideosFromProChargesAllowsNotesAndSnipAndScalesTo60Lessons()
            throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("retrieval-pro@ancora.study");
        // Promuove l'utente a Pro per verificare addebiti = 0 su range-empty
        entitlementService.grantAdminPlan(auth.userId(), Instant.now().plusSeconds(86400 * 30), "Test Fase 18");

        stubYouTubePlaylist(
                "PLnoTrans0001",
                "Corso Senza Sottotitoli",
                "public",
                List.of("vidNoTr0001", "vidNoTr0002"),
                List.of(
                        new VideoStub("vidNoTr0001", "[S01E01] Introduzione", "Docente", "PT15M0S", "public"),
                        new VideoStub("vidNoTr0002", "[S01E02] Limiti", "Docente", "PT18M0S", "public")
                )
        );

        MvcResult importRes = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLnoTrans0001",
                                "selectedVideoIds", List.of("vidNoTr0001", "vidNoTr0002"),
                                "createProject", true
                        )))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID projectId = UUID.fromString(
                objectMapper.readTree(importRes.getResponse().getContentAsString()).path("project").path("id").asText()
        );

        // 1. Studio generate su progetto di soli video senza trascrizione (anche con titolo "[S01E01]") -> 400 range-empty, 0 crediti Pro!
        mockMvc.perform(withSession(auth, post("/api/v1/projects/" + projectId + "/studio/generate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "kind": "summary",
                                  "scopeMode": "project_sources",
                                  "responseLanguage": "it"
                                }
                                """)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("range-empty"));

        // 2. Tutor senza imageDataUrl su video senza trascrizione -> 400 range-empty, 0 crediti Pro!
        mockMvc.perform(withSession(auth, post("/api/v1/ai/actions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "projectId", projectId.toString(),
                                "projectScopeMode", "project_sources",
                                "action", "ask",
                                "question", "Riassumi i concetti principali"
                        )))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("range-empty"));

        WIREMOCK.verify(0, postRequestedFor(urlPathEqualTo("/openai/v1/chat/completions")));
        Long spentAfterErrors = jdbcTemplate.queryForObject(
                "SELECT COALESCE(SUM(spent_micros), 0) FROM pro_ai_credit_cycles WHERE user_id = ?",
                Long.class, auth.userId()
        );
        assertThat(spentAfterErrors).isZero();

        // 3. Tutor CON imageDataUrl su video senza trascrizione -> permesso (200 SSE)!
        WIREMOCK.stubFor(WireMock.post(urlPathEqualTo("/openai/v1/chat/completions"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "text/event-stream")
                        .withBody(
                                "data: {\"choices\":[{\"delta\":{\"content\":\"Formula riconosciuta correttamente.\"}}]}\n\n"
                                + "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":50,\"completion_tokens\":10}}\n\n"
                                + "data: [DONE]\n\n"
                        )));

        mockMvc.perform(withSession(auth, post("/api/v1/ai/actions")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "projectId", projectId.toString(),
                                "projectScopeMode", "project_sources",
                                "action", "ask",
                                "question", "Spiega questa formula",
                                "imageDataUrl", TINY_PNG_DATA_URL
                        )))))
                .andExpect(status().isOk());

        // 4. Aggiungendo una nota di progetto, Studio generate riesce anche senza trascrizioni!
        mockMvc.perform(withSession(auth, post("/api/v1/projects/" + projectId + "/notes")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"body":"Appunto di sintesi sul teorema fondamentale del calcolo integrale."}
                                """)))
                .andExpect(status().isCreated());

        WIREMOCK.stubFor(WireMock.post(urlPathEqualTo("/openai/v1/chat/completions"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "choices": [{
                                    "message": {
                                      "content": "{\\"title\\":\\"Sintesi Progetto\\",\\"overview\\":\\"Riepilogo delle note sul calcolo integrale.\\",\\"sections\\":[{\\"heading\\":\\"Concetti\\",\\"bullets\\":[{\\"text\\":\\"Teorema fondamentale del calcolo.\\",\\"citation\\":\\"[S1]\\"}]}]}"
                                    }
                                  }],
                                  "usage": {"prompt_tokens": 120, "completion_tokens": 40}
                                }
                                """)));

        mockMvc.perform(withSession(auth, post("/api/v1/projects/" + projectId + "/studio/generate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "kind": "summary",
                                  "scopeMode": "project_sources",
                                  "responseLanguage": "it"
                                }
                                """)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.artifact.kind").value("summary"));

        // 5. Scaling a 60 lezioni trascritte: la risposta nella lezione 55 (oltre S25) viene recuperata via FTS cross-sorgente!
        UUID bigProjectId = UUID.randomUUID();
        Timestamp nowTs = Timestamp.from(Instant.now());
        jdbcTemplate.update(
                "INSERT INTO study_projects (id, user_id, title, color, created_at, updated_at) VALUES (?, ?, 'Corso 60 Lezioni', 'ink', ?, ?)",
                bigProjectId, auth.userId(), nowTs, nowTs
        );
        for (int i = 1; i <= 60; i++) {
            UUID docId = insertYouTubeDoc(auth.userId(), String.format("vid60_%05d", i), "Lezione " + i, false);
            jdbcTemplate.update(
                    "INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at) VALUES (?, ?, ?, TRUE, TRUE, ?)",
                    bigProjectId, docId, i - 1, nowTs
            );
            String srt = i == 55
                    ? "1\n00:00:01,000 --> 00:00:15,000\nIl teorema ergodico di Birkhoff garantisce la convergenza quasi ovunque delle medie temporali.\n"
                    : "1\n00:00:01,000 --> 00:00:15,000\nContenuto generico di introduzione alla lezione numero " + i + " sul calcolo differenziale.\n";
            mockMvc.perform(withSession(auth, post("/api/v1/media/" + docId + "/transcript")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "format", "srt",
                                    "content", srt
                            )))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.transcriptStatus").value("ready"));
        }

        ProjectRetrievalService.AssembledProjectContext ctx = projectRetrievalService.assembleContext(
                auth.userId(),
                bigProjectId,
                "project_sources",
                "Spiega il teorema ergodico di Birkhoff"
        );
        assertThat(ctx.assembledText()).contains("teorema ergodico di Birkhoff");
        assertThat(ctx.wordCount()).isLessThanOrEqualTo(15_000);
    }

    @Test
    void ADR0011_F_181_playlistOver5OwnVideosDownloadsFirst5CountsPendingAndCapsFailedAttemptsAt5() throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("own-playlist-7@ancora.study");

        // Collega canale YouTube proprietario (UC_TEST_CH, uguale al channelId degli stub playlist)
        EncryptionService.EncryptedPayload enc = encryptionService.encrypt("1//0gPlaylistOwnRefreshSecret999");
        Timestamp nowTs = Timestamp.from(Instant.now());
        jdbcTemplate.update(
                """
                INSERT INTO oauth_accounts (
                    id, user_id, provider, subject, email, scopes,
                    refresh_token_ciphertext, nonce, youtube_channel_id, youtube_channel_title,
                    created_at, updated_at
                )
                VALUES (?, ?, 'google', ?, 'own-playlist-7@ancora.study',
                        'openid email profile https://www.googleapis.com/auth/youtube.force-ssl',
                        ?, ?, 'UC_TEST_CH', 'Canale Proprio Marco', ?, ?)
                """,
                UUID.randomUUID(), auth.userId(), "yt-" + auth.userId(),
                enc.ciphertext(), enc.nonce(), nowTs, nowTs
        );

        WIREMOCK.stubFor(WireMock.post(urlPathEqualTo("/oauth2/token"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\":\"ya29.playlistOwnAccess123\"}")));

        List<String> ids7 = List.of(
                "vidOwn00001", "vidOwn00002", "vidOwn00003", "vidOwn00004",
                "vidOwn00005", "vidOwn00006", "vidOwn00007"
        );
        List<VideoStub> stubs7 = ids7.stream()
                .map(id -> new VideoStub(id, "Lezione Propria " + id, "Canale Proprio Marco", "PT12M0S", "public"))
                .toList();
        stubYouTubePlaylist("PLownSeven001", "Playlist Mia da 7 Video", "public", ids7, stubs7);

        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[{\"id\":\"cap-own-1\",\"snippet\":{\"language\":\"it\",\"trackKind\":\"standard\",\"status\":\"serving\"}}]}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions/cap-own-1"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/vtt")
                        .withBody("WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nContenuto della mia lezione.\n")));

        // 1. Import 7 video (> 5): scarica i primi 5 invece di 0, e segnala 2 pendenti
        MvcResult importRes = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLownSeven001",
                                "selectedVideoIds", ids7,
                                "createProject", true
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.createdCount").value(7))
                .andExpect(jsonPath("$.captionsImportedCount").value(5))
                .andExpect(jsonPath("$.captionsPendingOwnCount").value(2))
                .andReturn();

        JsonNode docs = objectMapper.readTree(importRes.getResponse().getContentAsString()).path("documents");
        assertThat(docs.get(0).path("transcriptStatus").asText()).isEqualTo("ready");
        assertThat(docs.get(4).path("transcriptStatus").asText()).isEqualTo("ready");
        assertThat(docs.get(5).path("transcriptStatus").asText()).isEqualTo("none");
        assertThat(docs.get(6).path("transcriptStatus").asText()).isEqualTo("none");
        WIREMOCK.verify(5, getRequestedFor(urlPathEqualTo("/youtube/v3/captions")));

        // 2. Il 6° video viene poi recuperato on-demand tramite retry singolo
        String sixthDocId = docs.get(5).path("id").asText();
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + sixthDocId + "/transcript/youtube")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptSource").value("youtube_oauth"));

        // 3. Seconda playlist di 7 video privi di sottotitoli: il cap 5 conta i TENTATI (max 5 chiamate captions.list!)
        WIREMOCK.resetRequests();
        List<String> emptyIds7 = List.of(
                "vidNoC00001", "vidNoC00002", "vidNoC00003", "vidNoC00004",
                "vidNoC00005", "vidNoC00006", "vidNoC00007"
        );
        List<VideoStub> emptyStubs7 = emptyIds7.stream()
                .map(id -> new VideoStub(id, "Senza Sub " + id, "Canale Proprio Marco", "PT10M0S", "public"))
                .toList();
        stubYouTubePlaylist("PLownEmpty002", "Playlist Senza Caption", "public", emptyIds7, emptyStubs7);
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[]}")));

        mockMvc.perform(withSession(auth, post("/api/v1/media/youtube/playlist/import")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "url", "https://www.youtube.com/playlist?list=PLownEmpty002",
                                "selectedVideoIds", emptyIds7,
                                "createProject", false
                        )))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.captionsImportedCount").value(0))
                .andExpect(jsonPath("$.captionsPendingOwnCount").value(7));
        WIREMOCK.verify(5, getRequestedFor(urlPathEqualTo("/youtube/v3/captions")));
    }

    // ---- Helper methods ----

    private record VideoStub(String id, String title, String channelTitle, String durationIso, String privacyStatus) {
    }

    private void stubYouTubePlaylist(
            String playlistId,
            String title,
            String privacyStatus,
            List<String> itemVideoIds,
            List<VideoStub> videoStubs
    ) throws Exception {
        Map<String, Object> plBody = Map.of(
                "items", List.of(Map.of(
                        "id", playlistId,
                        "snippet", Map.of(
                                "title", title,
                                "description", "Descrizione di " + title,
                                "channelTitle", "Canale Universitario"
                        ),
                        "contentDetails", Map.of("itemCount", itemVideoIds.size()),
                        "status", Map.of("privacyStatus", privacyStatus)
                ))
        );
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/playlists"))
                .withQueryParam("id", equalTo(playlistId))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(objectMapper.writeValueAsString(plBody))));

        List<Map<String, Object>> plItems = new ArrayList<>();
        for (int i = 0; i < itemVideoIds.size(); i++) {
            String vid = itemVideoIds.get(i);
            plItems.add(Map.of(
                    "snippet", Map.of(
                            "position", i,
                            "resourceId", Map.of("videoId", vid)
                    ),
                    "contentDetails", Map.of("videoId", vid)
            ));
        }
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/playlistItems"))
                .withQueryParam("playlistId", equalTo(playlistId))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(objectMapper.writeValueAsString(Map.of("items", plItems)))));

        List<Map<String, Object>> vidItems = new ArrayList<>();
        for (VideoStub v : videoStubs) {
            vidItems.add(Map.of(
                    "id", v.id(),
                    "snippet", Map.of(
                            "title", v.title(),
                            "channelId", "UC_TEST_CH",
                            "channelTitle", v.channelTitle(),
                            "description", "00:00 Introduzione\n05:00 Parte centrale"
                    ),
                    "contentDetails", Map.of("duration", v.durationIso()),
                    "status", Map.of("privacyStatus", v.privacyStatus())
            ));
        }
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/videos"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(objectMapper.writeValueAsString(Map.of("items", vidItems)))));
    }

    private UUID insertYouTubeDoc(UUID userId, String videoId, String title, boolean hidden) {
        UUID id = UUID.randomUUID();
        Timestamp nowTs = Timestamp.from(Instant.now());
        jdbcTemplate.update(
                """
                INSERT INTO documents (
                    id, user_id, title, author, original_format, render_kind, media_source,
                    youtube_video_id, source_url, size_bytes, status, transcript_status,
                    hidden_at, created_at, updated_at
                )
                VALUES (?, ?, ?, 'YouTube', 'youtube', 'media', 'youtube', ?, ?, 0, 'ready', 'none', ?, ?, ?)
                """,
                id, userId, title, videoId, "https://www.youtube.com/watch?v=" + videoId,
                hidden ? nowTs : null, nowTs, nowTs
        );
        return id;
    }

    private boolean documentExists(UUID docId) {
        Integer count = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM documents WHERE id = ?", Integer.class, docId);
        return count != null && count > 0;
    }

    private List<String> listAllS3Keys() {
        return s3Client.listObjectsV2(ListObjectsV2Request.builder().bucket(S3_BUCKET).build())
                .contents().stream().map(o -> o.key()).toList();
    }

    private void purgeAllS3Objects() {
        List<String> keys = listAllS3Keys();
        for (String key : keys) {
            s3Client.deleteObject(b -> b.bucket(S3_BUCKET).key(key));
        }
    }

    private void assertS3ObjectMissing(String key) {
        assertThatThrownBy(() -> s3Client.headObject(HeadObjectRequest.builder().bucket(S3_BUCKET).key(key).build()))
                .isInstanceOf(NoSuchKeyException.class);
    }

    private String readZipEntry(byte[] zipBytes, String entryName) throws Exception {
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

    private SessionAuth createAndLoginVerifiedUser(String email) throws Exception {
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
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

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf")).andReturn();
        Cookie csrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");

        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(csrfCookie)
                        .header("X-XSRF-TOKEN", csrfCookie.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", USER_PASS
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        Cookie freshCsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie activeCsrf = freshCsrf != null ? freshCsrf : csrfCookie;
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
            execGarage("/garage", "bucket", "create", S3_BUCKET);
            String keyOut = execGarage("/garage", "key", "create", "playlist-test-key");
            execGarage("/garage", "bucket", "allow", "--read", "--write", "--owner", S3_BUCKET, "--key", "playlist-test-key");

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
