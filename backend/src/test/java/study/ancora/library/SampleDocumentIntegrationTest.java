package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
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
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.S3Object;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.storage.StorageProperties;

/**
 * Test di integrazione end-to-end del documento di esempio interattivo (F-66, F-08, F-94, F-95, NF-05, NF-07, ADR 0014)
 * con PostgreSQL 17 + pgvector e Garage S3 reali via Testcontainers.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class SampleDocumentIntegrationTest {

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
            .withDatabaseName("ancora_sample_test")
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

    @DynamicPropertySource
    static void configureProps(DynamicPropertyRegistry registry) throws Exception {
        bootstrapGarage();
        String s3Endpoint = "http://" + GARAGE.getHost() + ":" + GARAGE.getMappedPort(3900);
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("ancora.storage.endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.public-endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.bucket", () -> "ancora-sample-bucket");
        registry.add("ancora.storage.region", () -> "garage");
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.ratelimit.upload-capacity", () -> "10");
    }

    private static synchronized void bootstrapGarage() throws Exception {
        if (garageAccessKey != null) {
            return;
        }
        String nodeId = waitForGarageNodeId();
        execGarage("layout", "assign", "-z", "dc1", "-c", "1G", nodeId);
        execGarage("layout", "apply", "--version", "1");
        execGarage("bucket", "create", "ancora-sample-bucket");
        String keyOut = execGarage("key", "create", "sample-test-key");
        Matcher idMatcher = Pattern.compile("Key ID:\\s*(\\S+)").matcher(keyOut);
        Matcher secMatcher = Pattern.compile("Secret key:\\s*(\\S+)").matcher(keyOut);
        if (!idMatcher.find() || !secMatcher.find()) {
            throw new IllegalStateException("Credenziali Garage S3 non trovate: " + keyOut);
        }
        garageAccessKey = idMatcher.group(1);
        garageSecretKey = secMatcher.group(1);
        execGarage("bucket", "allow", "--read", "--write", "--owner", "ancora-sample-bucket", "--key", garageAccessKey);
    }

    private static String waitForGarageNodeId() throws Exception {
        for (int attempt = 0; attempt < 30; attempt++) {
            ExecResult res = GARAGE.execInContainer("/garage", "-c", "/etc/garage.toml", "node", "id", "-q");
            if (res.getExitCode() == 0 && res.getStdout() != null && !res.getStdout().isBlank()) {
                String raw = res.getStdout().trim();
                int atIdx = raw.indexOf('@');
                return atIdx > 0 ? raw.substring(0, atIdx) : raw;
            }
            Thread.sleep(250);
        }
        throw new IllegalStateException("Garage node id non pronto");
    }

    private static String execGarage(String... args) throws Exception {
        String[] cmd = new String[args.length + 3];
        cmd[0] = "/garage";
        cmd[1] = "-c";
        cmd[2] = "/etc/garage.toml";
        System.arraycopy(args, 0, cmd, 3, args.length);
        ExecResult res = GARAGE.execInContainer(cmd);
        if (res.getExitCode() != 0) {
            throw new IllegalStateException("Comando Garage fallito: " + res.getStderr());
        }
        return res.getStdout();
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private S3Client s3Client;

    @Autowired
    private StorageProperties storageProperties;

    @Autowired
    private RateLimitService rateLimitService;

    @BeforeEach
    void resetState() {
        rateLimitService.resetAll();
        jdbcTemplate.execute(
                "TRUNCATE TABLE takedown_requests, document_tocs, document_chunks, review_logs, cards, highlights, notes, reading_positions, documents, users CASCADE"
        );
    }

    @Test
    void F_66_createSample_unverifiedAllowed_readyImmediately_searchable_coverAndContentValid_andDeletesCleanly() throws Exception {
        // Opzione 1A: anche un utente con email non ancora verificata può aprire subito la guida di esempio
        UserEntity unverified = seedUser("unverified.sample@esempio.it", "user", false, "it", Instant.now().minus(Duration.ofHours(1)));
        Cookie sess = login(unverified.getEmail());
        CsrfBundle csrf = fetchCsrf(sess);

        MvcResult createdRes = mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), csrf)
                        .cookie(sess)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\",\"completeOnboarding\":true}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("Guida rapida ad Ancora"))
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.isSample").value(true))
                .andExpect(jsonPath("$.hasCover").value(true))
                .andExpect(jsonPath("$.pageCount").value(3))
                .andExpect(jsonPath("$.language").value("it"))
                .andReturn();

        JsonNode docJson = objectMapper.readTree(createdRes.getResponse().getContentAsString());
        UUID docId = UUID.fromString(docJson.get("id").asText());
        long sizeBytes = docJson.get("sizeBytes").asLong();
        assertThat(sizeBytes).isGreaterThan(4_000L);

        // onboardingCompleted impostato atomicamente e storageUsedBytes allineato
        mockMvc.perform(get("/api/v1/me").cookie(sess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.onboardingCompleted").value(true))
                .andExpect(jsonPath("$.storageUsedBytes").value(sizeBytes));

        // Copertina WebP <= 400 px
        byte[] coverBytes = mockMvc.perform(get("/api/v1/documents/" + docId + "/cover").cookie(sess))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        BufferedImage coverImg = ImageIO.read(new ByteArrayInputStream(coverBytes));
        assertThat(coverImg).isNotNull();
        assertThat(coverImg.getWidth()).isLessThanOrEqualTo(400);

        // URL firmato S3 scaricabile sia render sia original=true
        MvcResult urlRes = mockMvc.perform(get("/api/v1/documents/" + docId + "/content-url").cookie(sess))
                .andExpect(status().isOk())
                .andReturn();
        String signedUrl = objectMapper.readTree(urlRes.getResponse().getContentAsString()).get("url").asText();
        HttpResponse<byte[]> dl = HttpClient.newHttpClient()
                .send(HttpRequest.newBuilder(URI.create(signedUrl)).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(dl.statusCode()).isEqualTo(200);
        assertThat(dl.body().length).isEqualTo((int) sizeBytes);

        // Chunk per pagina (3) e TOC persistito (3) + ricerca full-text IT
        Integer chunkCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_chunks WHERE document_id = ?", Integer.class, docId);
        Integer tocCount = jdbcTemplate.queryForObject(
                "SELECT jsonb_array_length(items) FROM document_tocs WHERE document_id = ?", Integer.class, docId);
        assertThat(chunkCount).isEqualTo(3);
        assertThat(tocCount).isEqualTo(3);

        mockMvc.perform(get("/api/v1/documents").param("q", "Ebbinghaus").cookie(sess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(docId.toString()))
                .andExpect(jsonPath("$.items[0].isSample").value(true));

        // Guardia OCR su sample -> 400 sample-ocr-not-needed
        mockMvc.perform(withCsrf(post("/api/v1/documents/" + docId + "/ocr"), csrf)
                        .cookie(sess)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"force\":true}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("sample-ocr-not-needed"));

        // Isolamento multiutente (NF-05)
        UserEntity other = seedUser("other.sample@esempio.it", "user", true, "en", Instant.now());
        Cookie otherSess = login(other.getEmail());
        mockMvc.perform(get("/api/v1/documents/" + docId).cookie(otherSess))
                .andExpect(status().isNotFound());

        // Eliminazione pulita: libera quota e rimuove S3 senza errori su chiavi duplicate
        mockMvc.perform(withCsrf(delete("/api/v1/documents/" + docId), csrf).cookie(sess))
                .andExpect(status().isNoContent());

        mockMvc.perform(get("/api/v1/me").cookie(sess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.storageUsedBytes").value(0));
        assertThat(listS3Keys("users/" + unverified.getId() + "/")).isEmpty();

        // Dopo la cancellazione, nuova richiesta in inglese crea la variante EN
        mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), csrf)
                        .cookie(sess)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"en\",\"completeOnboarding\":false}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("Quick Guide to Ancora"))
                .andExpect(jsonPath("$.language").value("en"));
    }

    @Test
    void F_66_idempotencyConcurrencyInactivityRestoreAndQuotaLimit() throws Exception {
        UserEntity user = seedUser("concurrent.sample@esempio.it", "user", true, "it", Instant.now().minus(Duration.ofDays(2)));
        Cookie sess = login(user.getEmail());
        CsrfBundle csrf = fetchCsrf(sess);

        // 1. Concorrenza reale: 2 chiamate parallele -> esattamente 1 riga DB, 1 incremento quota, 0 oggetti S3 orfani
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Callable<MvcResult> task = () -> {
                ready.countDown();
                go.await();
                return mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), csrf)
                                .cookie(sess)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"locale\":\"it\",\"completeOnboarding\":true}"))
                        .andReturn();
            };
            Future<MvcResult> f1 = pool.submit(task);
            Future<MvcResult> f2 = pool.submit(task);
            ready.await();
            go.countDown();
            MvcResult r1 = f1.get();
            MvcResult r2 = f2.get();

            assertThat(List.of(r1.getResponse().getStatus(), r2.getResponse().getStatus()))
                    .containsExactlyInAnyOrder(201, 200);
            String id1 = objectMapper.readTree(r1.getResponse().getContentAsString()).get("id").asText();
            String id2 = objectMapper.readTree(r2.getResponse().getContentAsString()).get("id").asText();
            assertThat(id1).isEqualTo(id2);

            Integer docRows = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM documents WHERE user_id = ?", Integer.class, user.getId());
            assertThat(docRows).isEqualTo(1);
            // Solo 2 oggetti S3 (render.pdf + cover.webp), nessuno del docId perdente
            assertThat(listS3Keys("users/" + user.getId() + "/")).hasSize(2);

            long sizeBytes = objectMapper.readTree(r1.getResponse().getContentAsString()).get("sizeBytes").asLong();
            Long usedAfter = jdbcTemplate.queryForObject(
                    "SELECT storage_used_bytes FROM users WHERE id = ?", Long.class, user.getId());
            assertThat(usedAfter).isEqualTo(sizeBytes);

            // 2. Chiamata sequenziale idempotente -> 200 OK stesso ID
            mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), csrf)
                            .cookie(sess)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"locale\":\"it\",\"completeOnboarding\":true}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(id1));

            // 3. Simulazione purge per inattività F-08 (render_key = NULL, size_bytes = 0) -> ripristino sulla stessa riga
            jdbcTemplate.update(
                    "UPDATE documents SET original_key = NULL, render_key = NULL, cover_key = NULL, size_bytes = 0 WHERE id = ?",
                    UUID.fromString(id1)
            );
            jdbcTemplate.update("UPDATE users SET storage_used_bytes = 0 WHERE id = ?", user.getId());

            mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), csrf)
                            .cookie(sess)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"locale\":\"it\",\"completeOnboarding\":false}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(id1))
                    .andExpect(jsonPath("$.renderVersion").value(2))
                    .andExpect(jsonPath("$.sizeBytes").value(sizeBytes));

            mockMvc.perform(get("/api/v1/documents/" + id1 + "/content-url").cookie(sess))
                    .andExpect(status().isOk());
        } finally {
            pool.shutdownNow();
        }

        // 4. Utente con quota piena -> 400 storage-quota-exceeded e zero oggetti S3 creati
        UserEntity fullUser = seedUser("full.quota@esempio.it", "user", true, "it", Instant.now());
        jdbcTemplate.update("UPDATE users SET storage_used_bytes = 2147483648 WHERE id = ?", fullUser.getId());
        Cookie fullSess = login(fullUser.getEmail());
        CsrfBundle fullCsrf = fetchCsrf(fullSess);
        mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), fullCsrf)
                        .cookie(fullSess)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("storage-quota-exceeded"));
        assertThat(listS3Keys("users/" + fullUser.getId() + "/")).isEmpty();
    }

    @Test
    void F_94_F_95_NF_07_adminSeparatesSampleFromOwnDocuments_blocksSampleTakedown_andRateLimitsSample() throws Exception {
        Instant now = Instant.now();
        UserEntity admin = seedUser("admin.sample@ancora.study", "admin", true, "it", now.minus(Duration.ofDays(10)));
        Cookie adminSess = login(admin.getEmail());
        CsrfBundle adminCsrf = fetchCsrf(adminSess);

        // Utente 1: ha aperto SOLO la guida di esempio e ha fatto una sottolineatura sulla guida (si è fermato lì!)
        UserEntity uSampleOnly = seedUser("only.sample@esempio.it", "user", true, "it", now.minus(Duration.ofDays(5)));
        Cookie s1 = login(uSampleOnly.getEmail());
        CsrfBundle c1 = fetchCsrf(s1);
        MvcResult sampleRes1 = mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), c1)
                        .cookie(s1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\",\"completeOnboarding\":true}"))
                .andExpect(status().isCreated())
                .andReturn();
        UUID sampleDocId1 = UUID.fromString(objectMapper.readTree(sampleRes1.getResponse().getContentAsString()).get("id").asText());
        seedHighlight(uSampleOnly.getId(), sampleDocId1, now.minus(Duration.ofDays(4)));

        // Takedown admin sulla guida di esempio -> bloccato con 400 sample-takedown-not-allowed
        mockMvc.perform(withCsrf(post("/api/v1/admin/takedowns"), adminCsrf)
                        .cookie(adminSess)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"documentId\":\"" + sampleDocId1 + "\",\"reporterEmail\":\"dmca@example.com\",\"reason\":\"Test\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("sample-takedown-not-allowed"));

        // Utente 2: ha aperto la guida di esempio E ha poi caricato un proprio PDF con sottolineatura entro 48h
        Instant u2Created = now.minus(Duration.ofDays(4));
        UserEntity uConverted = seedUser("converted.sample@esempio.it", "user", true, "it", u2Created);
        Cookie s2 = login(uConverted.getEmail());
        CsrfBundle c2 = fetchCsrf(s2);
        mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), c2)
                        .cookie(s2)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\",\"completeOnboarding\":true}"))
                .andExpect(status().isCreated());
        UUID ownDocId = seedOwnDocument(uConverted.getId(), u2Created.plus(Duration.ofHours(3)));
        seedHighlight(uConverted.getId(), ownDocId, u2Created.plus(Duration.ofHours(5)));

        // Metriche /admin: funnel principale conta SOLO contenuti propri (1/2), blocco sample mostra 2 aperti / 1 engaged / 1 convertito
        mockMvc.perform(get("/api/v1/admin/metrics").cookie(adminSess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.documentsWithHighlightPercent").value(100.0))
                .andExpect(jsonPath("$.activationFunnel.registeredCount").value(2))
                .andExpect(jsonPath("$.activationFunnel.firstDocumentCount").value(1))
                .andExpect(jsonPath("$.activationFunnel.firstHighlightCount").value(1))
                .andExpect(jsonPath("$.activationFunnel.activatedWithin48hCount").value(1))
                .andExpect(jsonPath("$.activationFunnel.sampleDocumentCount").value(2))
                .andExpect(jsonPath("$.activationFunnel.sampleEngagedCount").value(1))
                .andExpect(jsonPath("$.activationFunnel.sampleToOwnDocumentCount").value(1));

        // Rate limit NF-07 su POST /api/v1/documents/sample (upload-capacity = 10; 2 già usati -> altri 8 OK, 11° -> 429)
        for (int i = 0; i < 8; i++) {
            mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), c1)
                            .cookie(s1)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{}"))
                    .andExpect(status().isOk());
        }
        mockMvc.perform(withCsrf(post("/api/v1/documents/sample"), c1)
                        .cookie(s1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isTooManyRequests());
    }

    private UserEntity seedUser(String email, String role, boolean verified, String locale, Instant createdAt) {
        UserEntity u = new UserEntity();
        u.setId(UUID.randomUUID());
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode("PasswordTest2026!"));
        u.setDisplayName("Test User");
        u.setRole(role);
        u.setStatus("active");
        u.setPlan("free");
        u.setLocale(locale);
        u.setAgeConfirmedAt(createdAt);
        u.setTermsAcceptedAt(createdAt);
        if (verified) {
            u.setEmailVerifiedAt(createdAt);
        }
        u.setLastActiveAt(createdAt);
        u.setCreatedAt(createdAt);
        u.setUpdatedAt(createdAt);
        return userRepository.saveAndFlush(u);
    }

    private UUID seedOwnDocument(UUID userId, Instant createdAt) {
        UUID docId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO documents (
                    id, user_id, title, original_format, render_kind, size_bytes, status,
                    transcript_status, search_config, created_at, updated_at
                )
                VALUES (?, ?, 'Manuale proprio', 'pdf', 'pdf', 1024, 'ready', 'none', 'italian', ?, ?)
                """,
                docId, userId, Timestamp.from(createdAt), Timestamp.from(createdAt)
        );
        return docId;
    }

    private void seedHighlight(UUID userId, UUID docId, Instant createdAt) {
        jdbcTemplate.update(
                """
                INSERT INTO highlights (
                    id, user_id, document_id, color, quote, locator, search_config, created_at, updated_at
                )
                VALUES (?, ?, ?, 'yellow', 'Frase di prova', '{"kind":"pdf","page":1}'::jsonb, 'italian', ?, ?)
                """,
                UUID.randomUUID(), userId, docId, Timestamp.from(createdAt), Timestamp.from(createdAt)
        );
    }

    private Cookie login(String email) throws Exception {
        CsrfBundle anon = fetchCsrf(null);
        MvcResult res = mockMvc.perform(withCsrf(post("/api/v1/auth/login"), anon)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"PasswordTest2026!\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return res.getResponse().getCookie("ANCORA_SESSION");
    }

    private CsrfBundle fetchCsrf(Cookie session) throws Exception {
        MockHttpServletRequestBuilder req = get("/api/v1/auth/csrf");
        if (session != null) {
            req.cookie(session);
        }
        MvcResult res = mockMvc.perform(req).andExpect(status().isOk()).andReturn();
        Cookie xsrf = res.getResponse().getCookie("XSRF-TOKEN");
        return new CsrfBundle(xsrf, xsrf != null ? xsrf.getValue() : "");
    }

    private MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder req, CsrfBundle csrf) {
        if (csrf.cookie() != null) {
            req.cookie(csrf.cookie());
        }
        return req.header("X-XSRF-TOKEN", csrf.token());
    }

    private List<String> listS3Keys(String prefix) {
        return s3Client.listObjectsV2(ListObjectsV2Request.builder()
                        .bucket(storageProperties.bucket())
                        .prefix(prefix)
                        .build())
                .contents()
                .stream()
                .map(S3Object::key)
                .toList();
    }

    private record CsrfBundle(Cookie cookie, String token) {
    }
}
