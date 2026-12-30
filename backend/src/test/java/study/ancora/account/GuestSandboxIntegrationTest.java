package study.ancora.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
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
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.storage.StorageProperties;

/**
 * Test di integrazione completo della Sandbox Demo Ospite 1-clic (F-66, F-67, F-95, NF-03, NF-07, ADR 0016)
 * con PostgreSQL 17 + pgvector e Garage S3 reali via Testcontainers.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class GuestSandboxIntegrationTest {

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
            .withDatabaseName("ancora_guest_test")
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
        registry.add("ancora.storage.bucket", () -> "ancora-guest-bucket");
        registry.add("ancora.storage.region", () -> "garage");
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.guest.enabled", () -> "true");
        registry.add("ancora.guest.ttl-hours", () -> "24");
        registry.add("ancora.guest.max-active", () -> "4");
        registry.add("ancora.ratelimit.guest-capacity", () -> "6");
        registry.add("ancora.github.client-id", () -> "gh-guest-handoff-id");
        registry.add("ancora.github.client-secret", () -> "gh-guest-handoff-secret");
    }

    private static synchronized void bootstrapGarage() throws Exception {
        if (garageAccessKey != null) {
            return;
        }
        String nodeId = waitForGarageNodeId();
        execGarage("layout", "assign", "-z", "dc1", "-c", "1G", nodeId);
        execGarage("layout", "apply", "--version", "1");
        execGarage("bucket", "create", "ancora-guest-bucket");
        String keyOut = execGarage("key", "create", "guest-test-key");
        Matcher idMatcher = Pattern.compile("Key ID:\\s*(\\S+)").matcher(keyOut);
        Matcher secMatcher = Pattern.compile("Secret key:\\s*(\\S+)").matcher(keyOut);
        if (!idMatcher.find() || !secMatcher.find()) {
            throw new IllegalStateException("Credenziali Garage S3 non trovate: " + keyOut);
        }
        garageAccessKey = idMatcher.group(1);
        garageSecretKey = secMatcher.group(1);
        execGarage("bucket", "allow", "--read", "--write", "--owner", "ancora-guest-bucket", "--key", garageAccessKey);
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

    @Autowired
    private GuestCleanupService guestCleanupService;

    @BeforeEach
    void resetState() {
        rateLimitService.resetAll();
        jdbcTemplate.execute(
                "TRUNCATE TABLE guest_demo_daily_stats, ai_requests, study_artifacts, document_tocs, document_chunks, review_logs, cards, highlights, notes, reading_positions, documents, user_settings, email_tokens, oauth_accounts, users CASCADE"
        );
        jdbcTemplate.execute("DELETE FROM SPRING_SESSION");
    }

    @Test
    void F_67_launchItAndEn_seedsRichInteractiveGuide_isolatesTenants_andSpendsZeroAiRequests() throws Exception {
        // 1. system/status espone guestDemoEnabled=true
        mockMvc.perform(get("/api/v1/system/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.guestDemoEnabled").value(true));

        // 2. Avvio sandbox IT -> 201 Created + cookie sessione + seed pre-popolato
        GuestSession guestIt = launchGuest("it", "198.51.100.10");
        assertThat(guestIt.reused()).isFalse();
        assertThat(guestIt.sessionCookie()).isNotNull();

        mockMvc.perform(get("/api/v1/me").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isGuest").value(true))
                .andExpect(jsonPath("$.guestExpiresAt").isNotEmpty())
                .andExpect(jsonPath("$.emailVerified").value(false))
                .andExpect(jsonPath("$.storageQuotaBytes").value(0));

        // Sottolineature (2), Nota con [p. 2] (1), Artefatti Studio Summary + Feynman (2), Carte FSRS dovute (3)
        mockMvc.perform(get("/api/v1/documents/" + guestIt.docId() + "/highlights").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2));

        mockMvc.perform(get("/api/v1/documents/" + guestIt.docId() + "/notes").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].body").value(org.hamcrest.Matchers.startsWith("[p. 2] ")));

        MvcResult artifactsRes = mockMvc.perform(
                        get("/api/v1/documents/" + guestIt.docId() + "/studio/artifacts").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andReturn();
        JsonNode artifacts = objectMapper.readTree(artifactsRes.getResponse().getContentAsString());
        List<String> kinds = List.of(artifacts.get(0).get("kind").asText(), artifacts.get(1).get("kind").asText());
        assertThat(kinds).containsExactlyInAnyOrder("summary", "feynman");

        mockMvc.perform(get("/api/v1/review/stats").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dueTodayCount").value(3));

        mockMvc.perform(get("/api/v1/review/queue").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3));

        // Zero chiamate AI registrate e tutti gli elementi seed marcati is_sample_seed = TRUE
        Integer aiCount = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM ai_requests", Integer.class);
        assertThat(aiCount).isZero();
        Integer seedHighlights = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM highlights WHERE user_id = ? AND is_sample_seed = TRUE",
                Integer.class, guestIt.userId());
        Integer seedCards = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM cards WHERE user_id = ? AND is_sample_seed = TRUE",
                Integer.class, guestIt.userId());
        assertThat(seedHighlights).isEqualTo(2);
        assertThat(seedCards).isEqualTo(3);

        // 3. Avvio sandbox EN in isolamento completo (NF-03)
        GuestSession guestEn = launchGuest("en", "198.51.100.11");
        assertThat(guestEn.userId()).isNotEqualTo(guestIt.userId());
        assertThat(guestEn.docId()).isNotEqualTo(guestIt.docId());

        mockMvc.perform(get("/api/v1/documents/" + guestEn.docId()).cookie(guestEn.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Quick Guide to Ancora"))
                .andExpect(jsonPath("$.language").value("en"));

        // Guest B non vede nulla di Guest A
        mockMvc.perform(get("/api/v1/documents/" + guestIt.docId()).cookie(guestEn.sessionCookie()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/documents/" + guestIt.docId() + "/highlights").cookie(guestEn.sessionCookie()))
                .andExpect(status().isNotFound());

        // 4. Riuso idempotente + ri-creazione se l'ospite elimina la guida di esempio
        CsrfBundle csrfIt = fetchCsrf(guestIt.sessionCookie());
        mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), csrfIt)
                        .cookie(guestIt.sessionCookie())
                        .header("X-Forwarded-For", "198.51.100.10")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reused").value(true))
                .andExpect(jsonPath("$.sampleDocumentId").value(guestIt.docId().toString()));

        mockMvc.perform(withCsrf(delete("/api/v1/documents/" + guestIt.docId()), csrfIt)
                        .cookie(guestIt.sessionCookie()))
                .andExpect(status().isNoContent());

        MvcResult recreated = mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), csrfIt)
                        .cookie(guestIt.sessionCookie())
                        .header("X-Forwarded-For", "198.51.100.10")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reused").value(true))
                .andReturn();
        UUID recreatedDocId = UUID.fromString(
                objectMapper.readTree(recreated.getResponse().getContentAsString()).get("sampleDocumentId").asText()
        );
        assertThat(recreatedDocId).isNotEqualTo(guestIt.docId());
        mockMvc.perform(get("/api/v1/documents/" + recreatedDocId + "/highlights").cookie(guestIt.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2));
    }

    @Test
    void F_67_blockedVsAllowedEndpointsMatrix_enforces403ForExternalAndSensitiveActions() throws Exception {
        GuestSession guest = launchGuest("it", "198.51.100.20");
        CsrfBundle csrf = fetchCsrf(guest.sessionCookie());
        UUID docId = guest.docId();

        // Recupera 1 artefatto e 1 carta per testare delete/review
        JsonNode artifacts = objectMapper.readTree(
                mockMvc.perform(get("/api/v1/documents/" + docId + "/studio/artifacts").cookie(guest.sessionCookie()))
                        .andExpect(status().isOk())
                        .andReturn().getResponse().getContentAsString()
        );
        String artifactId = artifacts.get(0).get("id").asText();

        JsonNode queue = objectMapper.readTree(
                mockMvc.perform(get("/api/v1/review/queue").cookie(guest.sessionCookie()))
                        .andExpect(status().isOk())
                        .andReturn().getResponse().getContentAsString()
        ).get("items");
        String cardId = queue.get(0).get("card").get("id").asText();

        // --- BLOCCATI (403 guest-action-not-allowed) ---
        assertGuestBlocked(withCsrf(post("/api/v1/uploads"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"filename\":\"test.pdf\",\"mimeType\":\"application/pdf\",\"sizeBytes\":1024,\"sha256\":\"" + "a".repeat(64) + "\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/documents/" + docId + "/ocr"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"force\":true}"));
        assertGuestBlocked(withCsrf(delete("/api/v1/documents/" + docId + "/ocr"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(put("/api/v1/ai/keys/openrouter"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"apiKey\":\"sk-or-v1-test1234567890\"}"));
        assertGuestBlocked(withCsrf(delete("/api/v1/ai/keys/openrouter"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(get("/api/v1/ai/models").cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(post("/api/v1/ai/estimate"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"documentId\":\"" + docId + "\",\"action\":\"chapter_summary\",\"chapterText\":\"hello\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/ai/actions"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"explain\",\"selection\":\"test\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/ai/cards/suggest"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"documentId\":\"" + docId + "\",\"quote\":\"test\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/translate"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"hello\",\"to\":\"it\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/documents/" + docId + "/studio/generate"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"kind\":\"summary\",\"rangeMode\":\"page\",\"rangeLabel\":\"Pag. 1\",\"rangeText\":\"test text\"}"));
        assertGuestBlocked(withCsrf(delete("/api/v1/documents/" + docId + "/studio/artifacts/" + artifactId), csrf)
                .cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(post("/api/v1/media/youtube"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://www.youtube.com/watch?v=dQw4w9WgXcQ\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/media/youtube/playlist/preview"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://www.youtube.com/playlist?list=PL123456\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/media/url"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://example.com/lecture.mp3\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/integrations/youtube"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(delete("/api/v1/integrations/youtube"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(post("/api/v1/projects"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"Esame\"}"));
        UUID fakeProj = UUID.randomUUID();
        assertGuestBlocked(withCsrf(put("/api/v1/projects/" + fakeProj + "/exam"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"examDate\":\"2027-01-15\"}"));
        assertGuestBlocked(get("/api/v1/projects/" + fakeProj + "/exam/overview").cookie(guest.sessionCookie()));
        assertGuestBlocked(get("/api/v1/projects/" + fakeProj + "/exam/queue").cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(post("/api/v1/billing/checkout"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"planTier\":\"pro_monthly\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/billing/portal"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(post("/api/v1/feedback"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"category\":\"bug\",\"body\":\"Test\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/push/subscriptions"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"endpoint\":\"https://push.example/1\",\"p256dh\":\"abc\",\"auth\":\"def\"}"));
        assertGuestBlocked(withCsrf(post("/api/v1/auth/verify/resend"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(post("/api/v1/me/export"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(delete("/api/v1/me"), csrf).cookie(guest.sessionCookie()));
        assertGuestBlocked(withCsrf(put("/api/v1/settings"), csrf).cookie(guest.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"reminderEmail\":true}"));

        // --- CONSENTITI (200/201/204) ---
        mockMvc.perform(get("/api/v1/projects").cookie(guest.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(get("/api/v1/exams").cookie(guest.sessionCookie()))
                .andExpect(status().isOk());
        mockMvc.perform(withCsrf(put("/api/v1/settings"), csrf).cookie(guest.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"locale\":\"en\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(withCsrf(put("/api/v1/documents/" + docId + "/toc"), csrf).cookie(guest.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[{\"label\":\"Cap. 1\",\"pageNumber\":1}]}"))
                .andExpect(status().isNoContent());
        mockMvc.perform(withCsrf(post("/api/v1/highlights"), csrf).cookie(guest.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"documentId\":\"" + docId + "\",\"color\":\"green\",\"quote\":\"Nuova evidenziazione\",\"locator\":{\"kind\":\"pdf\",\"page\":1}}"))
                .andExpect(status().isCreated());
        mockMvc.perform(withCsrf(post("/api/v1/notes"), csrf).cookie(guest.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"documentId\":\"" + docId + "\",\"body\":\"[p. 1] Nota personale ospite\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(withCsrf(post("/api/v1/review/" + cardId), csrf).cookie(guest.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"rating\":3}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/documents/" + docId + "/export.md").cookie(guest.sessionCookie()))
                .andExpect(status().isOk());
        MvcResult apkgRes = mockMvc.perform(get("/api/v1/cards/export").param("format", "apkg").cookie(guest.sessionCookie()))
                .andExpect(status().isOk())
                .andReturn();
        byte[] apkgBytes = apkgRes.getResponse().getContentAsByteArray();
        assertThat(apkgBytes.length).isGreaterThan(100);
        // Header ZIP (PK\x03\x04)
        assertThat(apkgBytes[0]).isEqualTo((byte) 'P');
        assertThat(apkgBytes[1]).isEqualTo((byte) 'K');
    }

    @Test
    void F_67_expiryEnforcement_cleanupWorkerUtcStats_passwordForgotNoOp_andAdminExclusion() throws Exception {
        Instant now = Instant.now();
        // 1. Admin e utente reale per verifica isolamento F-95
        UserEntity admin = seedRealUser("admin.guesttest@ancora.study", "admin", true, now.minus(Duration.ofDays(10)));
        UserEntity realUser = seedRealUser("real.student@esempio.it", "user", true, now.minus(Duration.ofDays(3)));
        Cookie adminSess = loginRealUser(admin.getEmail());

        // 2. Due ospiti: guestEngaged (con interazione reale ieri UTC) e guestPassive (solo seed), più guestActive (non scaduto)
        GuestSession guestEngaged = launchGuest("it", "198.51.100.31");
        GuestSession guestPassive = launchGuest("en", "198.51.100.32");
        GuestSession guestActive = launchGuest("it", "198.51.100.33");

        // guestEngaged aggiunge una nota reale (is_sample_seed = FALSE)
        CsrfBundle engagedCsrf = fetchCsrf(guestEngaged.sessionCookie());
        mockMvc.perform(withCsrf(post("/api/v1/notes"), engagedCsrf)
                        .cookie(guestEngaged.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"documentId\":\"" + guestEngaged.docId() + "\",\"body\":\"Mia nota reale nella demo\"}"))
                .andExpect(status().isCreated());

        // Password forgot su email ospite -> 202 silenzioso e 0 token creati
        String guestEmail = jdbcTemplate.queryForObject(
                "SELECT email FROM users WHERE id = ?", String.class, guestActive.userId());
        CsrfBundle anonCsrf = fetchCsrf(null);
        mockMvc.perform(withCsrf(post("/api/v1/auth/password/forgot"), anonCsrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + guestEmail + "\"}"))
                .andExpect(status().isAccepted());
        Integer forgotTokens = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM email_tokens WHERE user_id = ?", Integer.class, guestActive.userId());
        assertThat(forgotTokens).isZero();

        // Inattività account Free non seleziona mai ospiti anche con last_active_at molto vecchio
        jdbcTemplate.update(
                "UPDATE users SET last_active_at = ? WHERE id = ?",
                Timestamp.from(now.minus(Duration.ofDays(500))),
                guestActive.userId()
        );
        assertThat(userRepository.findFreeAccountsToWarn(now.minus(Duration.ofDays(365)))).isEmpty();
        assertThat(userRepository.findFreeAccountsToPurgeFiles(now.minus(Duration.ofDays(395)))).isEmpty();

        // Scadenza rigida in DB per guestEngaged (created_at ieri UTC) e guestPassive
        Instant yesterday = now.minus(Duration.ofDays(1));
        LocalDate yesterdayUtc = LocalDate.ofInstant(yesterday, ZoneOffset.UTC);
        jdbcTemplate.update(
                "UPDATE users SET created_at = ?, guest_expires_at = ? WHERE id = ?",
                Timestamp.from(yesterday),
                Timestamp.from(now.minus(Duration.ofMinutes(2))),
                guestEngaged.userId()
        );
        jdbcTemplate.update(
                "UPDATE users SET guest_expires_at = ? WHERE id = ?",
                Timestamp.from(now.minus(Duration.ofMinutes(1))),
                guestPassive.userId()
        );

        // GuestSessionEnforcementFilter blocca subito le rotte autenticate con 401 guest-session-expired
        mockMvc.perform(get("/api/v1/me").cookie(guestEngaged.sessionCookie()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("guest-session-expired"));
        mockMvc.perform(get("/api/v1/documents").cookie(guestPassive.sessionCookie()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("guest-session-expired"));
        // Ma le rotte permitAll() restano 200 OK anche portando il cookie ospite scaduto!
        mockMvc.perform(get("/api/v1/system/status").cookie(guestPassive.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.guestDemoEnabled").value(true));

        // Worker sweep orario elimina i 2 scaduti (DB + S3 + SPRING_SESSION) lasciando intatto guestActive
        int purged = guestCleanupService.purgeExpiredGuests();
        assertThat(purged).isEqualTo(2);

        assertThat(userRepository.findById(guestEngaged.userId())).isEmpty();
        assertThat(userRepository.findById(guestPassive.userId())).isEmpty();
        assertThat(userRepository.findById(guestActive.userId())).isPresent();
        assertThat(listS3Keys("users/" + guestEngaged.userId() + "/")).isEmpty();
        assertThat(listS3Keys("users/" + guestPassive.userId() + "/")).isEmpty();
        assertThat(listS3Keys("users/" + guestActive.userId() + "/")).hasSize(2);

        // sessions_engaged registrato esattamente sul giorno UTC di created_at di guestEngaged (1, non 2!)
        Integer engagedYesterday = jdbcTemplate.queryForObject(
                "SELECT sessions_engaged FROM guest_demo_daily_stats WHERE day = ?",
                Integer.class,
                Date.valueOf(yesterdayUtc)
        );
        assertThat(engagedYesterday).isEqualTo(1);

        // Admin console: esclude gli ospiti dal funnel e dall'elenco utenti, ma espone i 3 contatori dedicati
        mockMvc.perform(get("/api/v1/admin/users").cookie(adminSess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(2)); // solo admin + realUser

        mockMvc.perform(get("/api/v1/admin/metrics").cookie(adminSess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activationFunnel.registeredCount").value(1)) // solo realUser
                .andExpect(jsonPath("$.guestDemoActiveCount").value(1))
                .andExpect(jsonPath("$.guestDemoLaunchesLast30d").value(3))
                .andExpect(jsonPath("$.guestDemoEngagedLast30d").value(1));
    }

    @Test
    void F_67_capacityCap_rateLimit_realUser409_andCleanAuthHandoff() throws Exception {
        // 1. Utente reale già autenticato -> POST /auth/guest ritorna 409 already-authenticated
        UserEntity realUser = seedRealUser("signedin.user@esempio.it", "user", true, Instant.now());
        Cookie realSess = loginRealUser(realUser.getEmail());
        CsrfBundle realCsrf = fetchCsrf(realSess);
        mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), realCsrf)
                        .cookie(realSess)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("already-authenticated"));

        // 2. Handoff pulito: ospite -> GET /api/v1/auth/github emette al massimo 1 Set-Cookie ANCORA_SESSION (niente Max-Age=0)
        GuestSession guestOAuth = launchGuest("en", "198.51.100.41");
        MvcResult oauthStart = mockMvc.perform(get("/api/v1/auth/github").cookie(guestOAuth.sessionCookie()))
                .andExpect(status().isFound())
                .andReturn();
        List<String> sessionSetCookies = oauthStart.getResponse().getHeaders(HttpHeaders.SET_COOKIE).stream()
                .filter(h -> h.startsWith("ANCORA_SESSION="))
                .toList();
        assertThat(sessionSetCookies).hasSizeLessThanOrEqualTo(1);
        assertThat(sessionSetCookies).noneMatch(h -> h.contains("Max-Age=0"));
        // L'ospite precedente è stato subito marcato scaduto liberando lo slot
        Instant expAfterOAuth = jdbcTemplate.queryForObject(
                "SELECT guest_expires_at FROM users WHERE id = ?", Timestamp.class, guestOAuth.userId()).toInstant();
        assertThat(expAfterOAuth).isBeforeOrEqualTo(Instant.now());

        // 3. Handoff ospite -> login reale crea sessione 30 giorni (2592000s), non 24h!
        GuestSession guestLogin = launchGuest("it", "198.51.100.42");
        CsrfBundle loginCsrf = fetchCsrf(guestLogin.sessionCookie());
        mockMvc.perform(withCsrf(post("/api/v1/auth/login"), loginCsrf)
                        .cookie(guestLogin.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"signedin.user@esempio.it\",\"password\":\"PasswordTest2026!\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isGuest").value(false));
        Integer maxInactiveSec = jdbcTemplate.queryForObject(
                "SELECT MAX(MAX_INACTIVE_INTERVAL) FROM SPRING_SESSION WHERE PRINCIPAL_NAME = ?",
                Integer.class,
                realUser.getId().toString()
        );
        assertThat(maxInactiveSec).isEqualTo(30 * 24 * 3600);

        // 4. Logout ospite invalida sessione e marca subito guest_expires_at <= now
        GuestSession guestLogout = launchGuest("it", "198.51.100.43");
        CsrfBundle logoutCsrf = fetchCsrf(guestLogout.sessionCookie());
        mockMvc.perform(withCsrf(post("/api/v1/auth/logout"), logoutCsrf)
                        .cookie(guestLogout.sessionCookie()))
                .andExpect(status().isNoContent());
        Instant expAfterLogout = jdbcTemplate.queryForObject(
                "SELECT guest_expires_at FROM users WHERE id = ?", Timestamp.class, guestLogout.userId()).toInstant();
        assertThat(expAfterLogout).isBeforeOrEqualTo(Instant.now());

        // 5. Tetto max-active (4): i 3 ospiti sopra sono già scaduti -> 4 nuovi ospiti OK, 5° -> 503 guest-demo-capacity-reached
        launchGuest("it", "198.51.100.51");
        launchGuest("it", "198.51.100.52");
        launchGuest("it", "198.51.100.53");
        launchGuest("it", "198.51.100.54");

        CsrfBundle capCsrf = fetchCsrf(null);
        mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), capCsrf)
                        .header("X-Forwarded-For", "198.51.100.55")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"en\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("guest-demo-capacity-reached"));

        // 6. Rate limit NF-07 sullo stesso IP (guest-capacity = 6): 6 richieste consumate -> 7ª 429
        rateLimitService.resetAll();
        for (int i = 0; i < 6; i++) {
            CsrfBundle rlCsrf = fetchCsrf(null);
            mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), rlCsrf)
                            .header("X-Forwarded-For", "198.51.100.99")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"locale\":\"it\"}"))
                    .andExpect(status().isServiceUnavailable()); // cap raggiunto ma bucket consumato
        }
        CsrfBundle rlCsrf7 = fetchCsrf(null);
        mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), rlCsrf7)
                        .header("X-Forwarded-For", "198.51.100.99")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"it\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
    }

    private void assertGuestBlocked(MockHttpServletRequestBuilder req) throws Exception {
        mockMvc.perform(req)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("guest-action-not-allowed"));
    }

    private GuestSession launchGuest(String locale, String forwardedIp) throws Exception {
        CsrfBundle csrf = fetchCsrf(null);
        MvcResult res = mockMvc.perform(withCsrf(post("/api/v1/auth/guest"), csrf)
                        .header("X-Forwarded-For", forwardedIp)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locale\":\"" + locale + "\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        UUID userId = UUID.fromString(json.get("profile").get("id").asText());
        UUID docId = UUID.fromString(json.get("sampleDocumentId").asText());
        boolean reused = json.get("reused").asBoolean();
        Cookie sessionCookie = res.getResponse().getCookie("ANCORA_SESSION");
        return new GuestSession(userId, docId, reused, sessionCookie);
    }

    private UserEntity seedRealUser(String email, String role, boolean verified, Instant createdAt) {
        UserEntity u = new UserEntity();
        u.setId(UUID.randomUUID());
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode("PasswordTest2026!"));
        u.setDisplayName("Real User");
        u.setRole(role);
        u.setStatus("active");
        u.setPlan("free");
        u.setLocale("it");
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

    private Cookie loginRealUser(String email) throws Exception {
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

    private record GuestSession(UUID userId, UUID docId, boolean reused, Cookie sessionCookie) {
    }

    private record CsrfBundle(Cookie cookie, String token) {
    }
}
