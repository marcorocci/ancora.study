package study.ancora.admin;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.WireMock;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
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
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.storage.StorageProperties;

/**
 * Test di integrazione completi della Fase 8:
 * - F-62: Primo avvio guidato (PUT /me/onboarding)
 * - F-63: Segnala un problema con screenshot opzionale su Garage S3 e notifica Mailgun UE all'admin
 * - F-90: Ruolo admin (403 ai non-admin), elenco utenti, sospensione e revoca immediata sessioni + audit log
 * - F-91: Cambio stato segnalazioni (new -> in_progress -> closed) con un tocco
 * - F-92: Lavori falliti e Riprova
 * - F-93: Richieste di rimozione con oscuramento immediato, notifica utente, ripristino e rimozione definitiva
 * - F-94: Cruscotto metriche beta con soli dati aggregati e zero contenuti privati degli utenti
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class AdminFeedbackAndOnboardingIntegrationTest {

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
            .withDatabaseName("ancora_admin_test")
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
        registry.add("ancora.storage.bucket", () -> "ancora-admin-bucket");
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.storage.path-style-access", () -> "true");
        registry.add("ancora.mail.provider", () -> "mailgun");
        registry.add("ancora.mail.mailgun-base-url", () -> wm);
        registry.add("ancora.mail.mailgun-domain", () -> "ancora.study");
        registry.add("ancora.mail.mailgun-api-key", () -> "test-mg-key");
        registry.add("ancora.admin.alert-email", () -> "marco-admin@ancora.study");
        registry.add("ancora.ratelimit.upload-capacity", () -> "200");
    }

    @AfterAll
    static void tearDownWireMock() {
        WIREMOCK.stop();
    }

    private static final String USER_PASS = "PasswordFase8Sicura!";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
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
        WIREMOCK.resetAll();
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/v3/ancora.study/messages"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"id\":\"<msg@ancora.study>\"}")));
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM admin_audit_log");
        jdbcTemplate.execute("DELETE FROM takedown_requests");
        jdbcTemplate.execute("DELETE FROM feedback");
        jdbcTemplate.execute("DELETE FROM jobs");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F_62_F_63_F_91_onboardingCompletionAndProblemReportWithScreenshotAndOneTapAdminStatusChange()
            throws Exception {
        SessionAuth student = createAndLoginUser("beta1@ancora.study", "user");
        SessionAuth admin = createAndLoginUser("admin@ancora.study", "admin");

        // 1. F-62: Primo avvio inizia onboardingCompleted=false, PUT /me/onboarding lo fissa a true in modo permanente
        mockMvc.perform(withSession(student, get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.onboardingCompleted").value(false));

        mockMvc.perform(withSession(student, put("/api/v1/me/onboarding")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.onboardingCompleted").value(true));

        mockMvc.perform(withSession(student, get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.onboardingCompleted").value(true));

        // 2. F-63: Invio segnalazione bloccante in multipart/form-data con screenshot PNG valido + email all'admin
        byte[] pngBytes = generateTinyPng();
        MockMultipartFile screenshotPart = new MockMultipartFile(
                "screenshot",
                "schermata-iphone.png",
                "image/png",
                pngBytes
        );

        MvcResult createdFb = mockMvc.perform(multipart("/api/v1/feedback")
                        .file(screenshotPart)
                        .param("category", "blocking")
                        .param("body", "Nei PDF su iPhone la selezione salta alla riga successiva")
                        .param("page", "/read/doc-1")
                        .cookie(student.sessionCookie(), student.csrfCookie())
                        .header("X-XSRF-TOKEN", student.csrfCookie().getValue())
                        .header("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.category").value("blocking"))
                .andExpect(jsonPath("$.status").value("new"))
                .andExpect(jsonPath("$.platform").value("iOS"))
                .andExpect(jsonPath("$.hasScreenshot").value(true))
                .andReturn();

        String fbId = objectMapper.readTree(createdFb.getResponse().getContentAsString()).get("id").asText();

        WIREMOCK.verify(postRequestedFor(urlEqualTo("/v3/ancora.study/messages"))
                .withRequestBody(containing("to=marco-admin%40ancora.study"))
                .withRequestBody(containing("selezione+salta")));

        // Anche invio JSON con immagine base64 e rifiuto di file non immagine
        String b64Png = "data:image/png;base64," + Base64.getEncoder().encodeToString(pngBytes);
        mockMvc.perform(withSession(student, post("/api/v1/feedback")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "category": "suggestion",
                                  "body": "Vorrei poter rinominare i colori delle sottolineature",
                                  "page": "/profile",
                                  "screenshotBase64": "%s"
                                }
                                """.formatted(b64Png))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.category").value("suggestion"))
                .andExpect(jsonPath("$.hasScreenshot").value(true));

        MockMultipartFile fakeImage = new MockMultipartFile(
                "screenshot", "eseguibile.png", "image/png", "MZ-non-una-immagine".getBytes(StandardCharsets.UTF_8)
        );
        mockMvc.perform(multipart("/api/v1/feedback")
                        .file(fakeImage)
                        .param("body", "Test formato ostile")
                        .cookie(student.sessionCookie(), student.csrfCookie())
                        .header("X-XSRF-TOKEN", student.csrfCookie().getValue()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-screenshot-format"));

        // 3. F-91: Admin visualizza le segnalazioni, apre lo screenshot firmato S3 e cambia stato con un tocco
        mockMvc.perform(withSession(admin, get("/api/v1/admin/feedback").param("status", "new")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2));

        MvcResult ssRedirect = mockMvc.perform(withSession(admin,
                        get("/api/v1/admin/feedback/" + fbId + "/screenshot")))
                .andExpect(status().isFound())
                .andExpect(header().exists("Location"))
                .andReturn();
        HttpResponse<byte[]> downloadedPng = httpClient.send(
                HttpRequest.newBuilder(URI.create(ssRedirect.getResponse().getHeader("Location"))).GET().build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(downloadedPng.statusCode()).isEqualTo(200);
        assertThat(downloadedPng.body()).isEqualTo(pngBytes);

        mockMvc.perform(withSession(admin, patch("/api/v1/admin/feedback/" + fbId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"in_progress\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("in_progress"));

        mockMvc.perform(withSession(admin, patch("/api/v1/admin/feedback/" + fbId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"closed\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("closed"));
    }

    @Test
    void F_90_F_92_F_93_F_94_adminUsersSuspensionFailedJobRetryTakedownLifecycleMetricsPrivacyAndAuditLog()
            throws Exception {
        SessionAuth student = createAndLoginUser("alice-beta@ancora.study", "user");
        SessionAuth admin = createAndLoginUser("marco@ancora.study", "admin");

        // Crea due documenti privati di Alice con titolo/testo riservato + una sottolineatura e un lavoro fallito
        String secretBookTitle = "Titolo Riservato Diario Segreto di Alice";
        String secretHighlightQuote = "Frase riservata evidenziata da Alice che non deve comparire in Admin";

        DocumentEntity docToRestore = createStoredDocument(student.userId(), secretBookTitle, 1_048_576L, "ready");
        DocumentEntity docToRemove = createStoredDocument(student.userId(), "Secondo Libro Segreto", 2_097_152L, "failed");

        UUID hlId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO highlights (id, user_id, document_id, color, locator, quote, search_config, created_at, updated_at)
                VALUES (?, ?, ?, 'yellow', '{"kind":"ebook","cfi":"epubcfi(/6/2)"}'::jsonb, ?, 'italian', NOW(), NOW())
                """,
                hlId,
                student.userId(),
                docToRestore.getId(),
                secretHighlightQuote
        );

        UUID failedJobId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO jobs (id, user_id, type, document_id, status, attempts, max_attempts, error, created_at, updated_at)
                VALUES (?, ?, 'PROCESS_DOCUMENT', ?, 'failed', 3, 3, 'Pandoc oltre il timeout di 5 minuti', NOW(), NOW())
                """,
                failedJobId,
                student.userId(),
                docToRemove.getId()
        );

        // 1. F-94: Metriche aggregate e liste admin NON contengono mai titoli o citazioni private degli utenti!
        MvcResult metricsRes = mockMvc.perform(withSession(admin, get("/api/v1/admin/metrics")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalUsers").value(2))
                .andExpect(jsonPath("$.documentsWithHighlightPercent").value(100.0))
                .andExpect(jsonPath("$.failedJobsCount").value(1))
                .andReturn();
        String metricsBody = metricsRes.getResponse().getContentAsString();
        assertThat(metricsBody).doesNotContain(secretBookTitle).doesNotContain(secretHighlightQuote);

        MvcResult usersRes = mockMvc.perform(withSession(admin, get("/api/v1/admin/users").param("q", "alice")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].email").value("alice-beta@ancora.study"))
                .andExpect(jsonPath("$.items[0].storageUsedBytes").value(3_145_728L))
                .andReturn();
        assertThat(usersRes.getResponse().getContentAsString())
                .doesNotContain(secretBookTitle)
                .doesNotContain(secretHighlightQuote);

        // 2. F-92: Lavori falliti e Riprova -> rimette il job in stato 'queued' con attempts = 0
        MvcResult jobsRes = mockMvc.perform(withSession(admin, get("/api/v1/admin/jobs").param("status", "failed")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(failedJobId.toString()))
                .andExpect(jsonPath("$.items[0].error").value("Pandoc oltre il timeout di 5 minuti"))
                .andReturn();
        assertThat(jobsRes.getResponse().getContentAsString()).doesNotContain("Secondo Libro Segreto");

        mockMvc.perform(withSession(admin, post("/api/v1/admin/jobs/" + failedJobId + "/retry")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("queued"))
                .andExpect(jsonPath("$.attempts").value(0));

        // 3. F-93: Richiesta di rimozione 1 -> oscuramento immediato a Alice, notifica email, decisione finale = restore
        MvcResult td1Res = mockMvc.perform(withSession(admin, post("/api/v1/admin/takedowns")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "documentId": "%s",
                                  "reporterEmail": "editore@esempio.it",
                                  "reason": "Verifica titolarità licenza didattica",
                                  "notifyUser": false
                                }
                                """.formatted(docToRestore.getId()))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("open"))
                .andExpect(jsonPath("$.contentHiddenAt").isNotEmpty())
                .andExpect(jsonPath("$.userNotifiedAt").isEmpty())
                .andReturn();
        String td1Id = objectMapper.readTree(td1Res.getResponse().getContentAsString()).get("id").asText();

        // Alice non vede più il documento né in libreria, né nel dettaglio, né nella ricerca globale!
        mockMvc.perform(withSession(student, get("/api/v1/documents/" + docToRestore.getId())))
                .andExpect(status().isNotFound());
        mockMvc.perform(withSession(student, get("/api/v1/documents")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1));
        mockMvc.perform(withSession(student, get("/api/v1/search").param("q", "riservata")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.highlights.length()").value(0));

        // Passaggio intermedio: notifica utente tracciata con data
        mockMvc.perform(withSession(admin, patch("/api/v1/admin/takedowns/" + td1Id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"notifyUser\":true}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("notified"))
                .andExpect(jsonPath("$.userNotifiedAt").isNotEmpty());

        // Decisione finale = restore -> il documento torna subito visibile a Alice!
        mockMvc.perform(withSession(admin, patch("/api/v1/admin/takedowns/" + td1Id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"restore\",\"decisionNote\":\"Licenza personale dimostrata\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("restored"))
                .andExpect(jsonPath("$.decision").value("restore"))
                .andExpect(jsonPath("$.closedAt").isNotEmpty());

        mockMvc.perform(withSession(student, get("/api/v1/documents/" + docToRestore.getId())))
                .andExpect(status().isOk());

        // 4. F-93: Richiesta di rimozione 2 con decisione finale = remove -> elimina file e libera quota di Alice
        MvcResult td2Res = mockMvc.perform(withSession(admin, post("/api/v1/admin/takedowns")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "documentId": "%s",
                                  "reporterEmail": "legal@editore.it",
                                  "reason": "Violazione accertata dei Termini d'uso",
                                  "notifyUser": true
                                }
                                """.formatted(docToRemove.getId()))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("notified"))
                .andExpect(jsonPath("$.userNotifiedAt").isNotEmpty())
                .andReturn();
        String td2Id = objectMapper.readTree(td2Res.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(withSession(admin, patch("/api/v1/admin/takedowns/" + td2Id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"remove\",\"decisionNote\":\"Rimozione definitiva\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("removed"))
                .andExpect(jsonPath("$.closedAt").isNotEmpty());

        assertThat(documentRepository.findById(docToRemove.getId())).isEmpty();
        assertThat(userRepository.findById(student.userId()).orElseThrow().getStorageUsedBytes())
                .isEqualTo(1_048_576L);

        // 5. F-90: Admin non può auto-sospendersi; sospendendo Alice le sue sessioni vengono revocate subito
        mockMvc.perform(withSession(admin, patch("/api/v1/admin/users/" + admin.userId())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"suspended\"}")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("cannot-suspend-self"));

        mockMvc.perform(withSession(admin, patch("/api/v1/admin/users/" + student.userId())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"suspended\"}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("suspended"));

        // La vecchia sessione di Alice non è più valida (401) e un nuovo login risponde 403 account-suspended
        mockMvc.perform(withSession(student, get("/api/v1/me")))
                .andExpect(status().isUnauthorized());

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf")).andReturn();
        Cookie csrf = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "alice-beta@ancora.study",
                                "password", USER_PASS
                        ))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("account-suspended"));

        // 6. F-90: Tutte le azioni dell'amministratore sono state registrate in admin_audit_log
        MvcResult auditRes = mockMvc.perform(withSession(admin, get("/api/v1/admin/audit")))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode auditItems = objectMapper.readTree(auditRes.getResponse().getContentAsString()).get("items");
        assertThat(auditItems.size()).isGreaterThanOrEqualTo(6);
        String auditText = auditItems.toString();
        assertThat(auditText)
                .contains("job.retry")
                .contains("takedown.register")
                .contains("takedown.notify_user")
                .contains("takedown.decide_restore")
                .contains("takedown.decide_remove")
                .contains("user.suspend")
                .doesNotContain(secretBookTitle);
    }

    @Test
    void F_90_F_04_adminDeleteUserGuardsCascadeS3CleanupSessionsRevokedAuditZeroPiiAndConcurrency()
            throws Exception {
        SessionAuth admin = createAndLoginUser("marco-owner@ancora.study", "admin");
        SessionAuth otherAdmin = createAndLoginUser("co-admin@ancora.study", "admin");
        SessionAuth testUser = createAndLoginUser("test-delete@ancora.study", "user");

        // Utente di test con email non verificata per verificare emailVerified=false e test di concorrenza
        Instant now = Instant.now();
        UUID unverifiedUserId = UUID.randomUUID();
        UserEntity unverified = new UserEntity();
        unverified.setId(unverifiedUserId);
        unverified.setEmail("unverified-test@ancora.study");
        unverified.setDisplayName("Unverified");
        unverified.setPasswordHash(passwordEncoder.encode(USER_PASS));
        unverified.setEmailVerifiedAt(null);
        unverified.setLocale("it");
        unverified.setRole("user");
        unverified.setStatus("active");
        unverified.setPlan("free");
        unverified.setAgeConfirmedAt(now);
        unverified.setTermsAcceptedAt(now);
        unverified.setLastActiveAt(now);
        unverified.setCreatedAt(now);
        unverified.setUpdatedAt(now);
        userRepository.saveAndFlush(unverified);

        // Utente guest temporaneo (non eliminabile da questo endpoint)
        UUID guestUserId = UUID.randomUUID();
        UserEntity guest = new UserEntity();
        guest.setId(guestUserId);
        guest.setEmail("guest-" + guestUserId + "@guest.ancora.invalid");
        guest.setDisplayName("Ospite");
        guest.setLocale("it");
        guest.setRole("user");
        guest.setStatus("active");
        guest.setPlan("free");
        guest.setGuest(true);
        guest.setGuestExpiresAt(now.plusSeconds(3600));
        guest.setAgeConfirmedAt(now);
        guest.setTermsAcceptedAt(now);
        guest.setLastActiveAt(now);
        guest.setCreatedAt(now);
        guest.setUpdatedAt(now);
        userRepository.saveAndFlush(guest);

        // Piano Pro scaduto sul testUser per verificare che l'audit registri il piano EFFETTIVO ('free'), non il raw
        jdbcTemplate.update(
                "UPDATE users SET plan = 'pro', plan_tier = 'admin_comp', plan_expires_at = ? WHERE id = ?",
                Timestamp.from(now.minusSeconds(3600)),
                testUser.userId()
        );

        // Documento reale su DB + Garage S3, sottolineatura e wallet trial F-191
        String secretTitle = "Libro Privato Test Da Cancellare";
        DocumentEntity doc = createStoredDocument(testUser.userId(), secretTitle, 524_288L, "ready");
        jdbcTemplate.update(
                """
                INSERT INTO highlights (id, user_id, document_id, color, locator, quote, search_config, created_at, updated_at)
                VALUES (?, ?, ?, 'yellow', '{"kind":"ebook","cfi":"epubcfi(/6/2)"}'::jsonb, 'Citazione privata', 'italian', NOW(), NOW())
                """,
                UUID.randomUUID(),
                testUser.userId(),
                doc.getId()
        );
        UUID trialWalletId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO trial_ai_wallets (id, user_id, email_hmac, budget_micros, spent_micros)
                VALUES (?, ?, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 100000, 10000)
                """,
                trialWalletId,
                testUser.userId()
        );

        // Verifica che GET /api/v1/admin/users esponga emailVerified correttamente (true / false)
        mockMvc.perform(withSession(admin, get("/api/v1/admin/users")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.email == 'test-delete@ancora.study')].emailVerified").value(true))
                .andExpect(jsonPath("$.items[?(@.email == 'unverified-test@ancora.study')].emailVerified").value(false));

        // 1. Protezioni: senza CSRF -> 403
        mockMvc.perform(delete("/api/v1/admin/users/" + testUser.userId())
                        .cookie(admin.sessionCookie()))
                .andExpect(status().isForbidden());

        // 2. Protezioni: auto-eliminazione -> 400 cannot-delete-self
        mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + admin.userId())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("cannot-delete-self"));
        assertThat(userRepository.findById(admin.userId())).isPresent();

        // 3. Protezioni: eliminazione di un altro admin -> 400 cannot-delete-admin
        mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + otherAdmin.userId())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("cannot-delete-admin"));
        assertThat(userRepository.findById(otherAdmin.userId())).isPresent();

        // 4. Protezioni: eliminazione ospite temporaneo -> 400 cannot-delete-guest
        mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + guestUserId)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("cannot-delete-guest"));
        assertThat(userRepository.findById(guestUserId)).isPresent();

        // 5. Protezioni: utente inesistente -> 404 user-not-found (mai 401!)
        mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + UUID.randomUUID())))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("user-not-found"));

        // 6. Eliminazione reale dell'account di test: DB cascade, Garage S3, sessioni, wallet trial F-191 e audit zero-PII
        mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + testUser.userId())))
                .andExpect(status().isNoContent());

        assertThat(userRepository.findById(testUser.userId())).isEmpty();
        assertThat(documentRepository.findById(doc.getId())).isEmpty();
        Integer hlCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM highlights WHERE user_id = ?",
                Integer.class,
                testUser.userId()
        );
        assertThat(hlCount).isZero();

        // Oggetti Garage S3 sotto users/{id}/ completamente svuotati
        ListObjectsV2Response s3After = s3Client.listObjectsV2(ListObjectsV2Request.builder()
                .bucket(storageProperties.bucket())
                .prefix("users/" + testUser.userId() + "/")
                .build());
        assertThat(s3After.contents()).isEmpty();

        // Wallet trial F-191 resta orfano con retention_until valorizzato (anti-abuso intatto)
        Map<String, Object> walletRow = jdbcTemplate.queryForMap(
                "SELECT user_id, retention_until FROM trial_ai_wallets WHERE id = ?",
                trialWalletId
        );
        assertThat(walletRow.get("user_id")).isNull();
        assertThat(walletRow.get("retention_until")).isNotNull();

        // Sessione dell'utente eliminato subito revocata (401) e login fallito (401)
        mockMvc.perform(withSession(testUser, get("/api/v1/me")))
                .andExpect(status().isUnauthorized());

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf")).andReturn();
        Cookie csrf = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "test-delete@ancora.study",
                                "password", USER_PASS
                        ))))
                .andExpect(status().isUnauthorized());

        // Ripetizione idempotente del DELETE -> 404 senza raddoppiare l'audit
        mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + testUser.userId())))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("user-not-found"));

        // Audit immutabile: 1 sola voce user.delete, piano effettivo 'free', zero PII (niente email né titoli)
        List<Map<String, Object>> deleteAudits = jdbcTemplate.queryForList(
                "SELECT action, target_type, target_id, details::text AS details_json "
                        + "FROM admin_audit_log WHERE action = 'user.delete' AND target_id = ?",
                testUser.userId().toString()
        );
        assertThat(deleteAudits).hasSize(1);
        String detailsJson = (String) deleteAudits.getFirst().get("details_json");
        JsonNode detailsNode = objectMapper.readTree(detailsJson);
        assertThat(detailsNode.get("previousPlan").asText()).isEqualTo("free");
        assertThat(detailsNode.get("previousTier").asText()).isEqualTo("free");
        assertThat(detailsNode.get("hadRecurringSubscription").asBoolean()).isFalse();
        assertThat(detailsNode.get("storageUsedBytes").asLong()).isEqualTo(524_288L);
        assertThat(detailsJson)
                .doesNotContain("test-delete@ancora.study")
                .doesNotContain(secretTitle);

        // 7. Stress concorrenza: 2 DELETE paralleli sullo stesso account -> esattamente 1 x 204 e 1 x 404, 1 solo audit
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            Future<Integer> f1 = pool.submit(() -> {
                ready.countDown();
                go.await();
                return mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + unverifiedUserId)))
                        .andReturn().getResponse().getStatus();
            });
            Future<Integer> f2 = pool.submit(() -> {
                ready.countDown();
                go.await();
                return mockMvc.perform(withSession(admin, delete("/api/v1/admin/users/" + unverifiedUserId)))
                        .andReturn().getResponse().getStatus();
            });
            ready.await();
            go.countDown();
            List<Integer> statuses = List.of(f1.get(), f2.get());
            assertThat(statuses).containsExactlyInAnyOrder(204, 404);
        } finally {
            pool.shutdownNow();
        }
        Integer concurrentAudits = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM admin_audit_log WHERE action = 'user.delete' AND target_id = ?",
                Integer.class,
                unverifiedUserId.toString()
        );
        assertThat(concurrentAudits).isEqualTo(1);
    }

    static Stream<Arguments> protectedAdminEndpoints() {
        UUID fakeId = UUID.fromString("00000000-0000-0000-0000-000000000001");
        return Stream.of(
                Arguments.of("GET", "/api/v1/admin/users", null),
                Arguments.of("PATCH", "/api/v1/admin/users/" + fakeId, "{\"status\":\"suspended\"}"),
                Arguments.of("PATCH", "/api/v1/admin/users/" + fakeId + "/plan", "{\"plan\":\"pro\"}"),
                Arguments.of("DELETE", "/api/v1/admin/users/" + fakeId, null),
                Arguments.of("GET", "/api/v1/admin/feedback", null),
                Arguments.of("PATCH", "/api/v1/admin/feedback/" + fakeId, "{\"status\":\"closed\"}"),
                Arguments.of("GET", "/api/v1/admin/feedback/" + fakeId + "/screenshot", null),
                Arguments.of("GET", "/api/v1/admin/jobs", null),
                Arguments.of("POST", "/api/v1/admin/jobs/" + fakeId + "/retry", "{}"),
                Arguments.of("GET", "/api/v1/admin/takedowns", null),
                Arguments.of("POST", "/api/v1/admin/takedowns",
                        "{\"documentId\":\"" + fakeId + "\",\"reporterEmail\":\"a@b.it\",\"reason\":\"x\"}"),
                Arguments.of("PATCH", "/api/v1/admin/takedowns/" + fakeId, "{\"decision\":\"restore\"}"),
                Arguments.of("GET", "/api/v1/admin/metrics", null),
                Arguments.of("GET", "/api/v1/admin/audit", null)
        );
    }

    @ParameterizedTest
    @MethodSource("protectedAdminEndpoints")
    void F_90_nonAdminUserReceives403OnEveryAdminEndpoint(
            String method,
            String path,
            String body
    ) throws Exception {
        SessionAuth normalUser = createAndLoginUser("non-admin@ancora.study", "user");

        MockHttpServletRequestBuilder req = switch (method) {
            case "POST" -> post(path);
            case "PATCH" -> patch(path);
            case "DELETE" -> delete(path);
            default -> get(path);
        };
        if (body != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(body);
        }

        mockMvc.perform(withSession(normalUser, req))
                .andExpect(status().isForbidden());
    }

    // =========================================================================
    // Helper di test
    // =========================================================================

    private DocumentEntity createStoredDocument(UUID userId, String title, long sizeBytes, String status) {
        UUID docId = UUID.randomUUID();
        String key = "users/" + userId + "/documents/" + docId + "/original.epub";
        s3Client.putObject(
                PutObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(key)
                        .contentType("application/epub+zip")
                        .build(),
                RequestBody.fromBytes("contenuto-di-prova".getBytes(StandardCharsets.UTF_8))
        );

        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(docId);
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore");
        doc.setLanguage("it");
        doc.setSearchConfig("italian");
        doc.setOriginalFormat("epub");
        doc.setRenderKind("ebook");
        doc.setOriginalKey(key);
        doc.setRenderKey(key);
        doc.setSizeBytes(sizeBytes);
        doc.setStatus(status);
        doc.setTranscriptStatus("none");
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        documentRepository.saveAndFlush(doc);

        jdbcTemplate.update(
                "UPDATE users SET storage_used_bytes = storage_used_bytes + ?, updated_at = ? WHERE id = ?",
                sizeBytes,
                Timestamp.from(now),
                userId
        );
        return doc;
    }

    private SessionAuth createAndLoginUser(String email, String role) throws Exception {
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName(email.substring(0, email.indexOf('@')));
        user.setPasswordHash(passwordEncoder.encode(USER_PASS));
        user.setEmailVerifiedAt(now);
        user.setLocale("it");
        user.setRole(role);
        user.setStatus("active");
        user.setPlan("free");
        user.setAgeConfirmedAt(now);
        user.setTermsAcceptedAt(now);
        user.setLastActiveAt(now);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);
        userRepository.saveAndFlush(user);

        UserSettingsEntity settings = new UserSettingsEntity();
        settings.setUserId(user.getId());
        settings.setUpdatedAt(now);
        settingsRepository.saveAndFlush(settings);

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

    private static byte[] generateTinyPng() throws Exception {
        BufferedImage img = new BufferedImage(16, 16, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(0x1F, 0x3A, 0x5F));
        g.fillRect(0, 0, 16, 16);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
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
            execGarage("/garage", "bucket", "create", "ancora-admin-bucket");
            String keyOut = execGarage("/garage", "key", "create", "admin-test-key");
            execGarage("/garage", "bucket", "allow", "--read", "--write", "--owner", "ancora-admin-bucket", "--key", "admin-test-key");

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
