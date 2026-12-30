package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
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
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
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
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.admin.AdminDtos;
import study.ancora.admin.AdminService;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.pipeline.DocumentJobWorker;
import study.ancora.library.pipeline.DocumentValidationException;
import study.ancora.library.pipeline.OcrPdfProcessor;
import study.ancora.library.pipeline.OcrPipelineService;

/**
 * Test di integrazione end-to-end Fase 12 OCR (PostgreSQL 17 + pgvector e Garage S3 reali):
 * rilevamento PDF scansionati, accodamento automatico e manuale, limiti anti-abuso e whitelist,
 * esecuzione nel worker con aggiornamento render.pdf, tsv e rigenerazione document_chunks,
 * gestione errori OCR senza degradare status='ready' e retry da pannello /admin.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Testcontainers(disabledWithoutDocker = true)
class OcrPipelineIntegrationTest {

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
            admin_token = "test-ocr-admin-token"
            """;

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    )
            .withDatabaseName("ancora_ocr_test")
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
    static void registerProperties(DynamicPropertyRegistry registry) {
        ensureGarageInitialized();
        String s3Url = "http://" + GARAGE.getHost() + ":" + GARAGE.getMappedPort(3900);
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("ancora.storage.endpoint", () -> s3Url);
        registry.add("ancora.storage.public-endpoint", () -> s3Url);
        registry.add("ancora.storage.bucket", () -> "ancora-ocr-files");
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.storage.health-enabled", () -> "true");
    }

    private static synchronized void ensureGarageInitialized() {
        if (garageAccessKey != null) {
            return;
        }
        try {
            String nodeId = null;
            for (int attempt = 0; attempt < 20; attempt++) {
                ExecResult res = GARAGE.execInContainer("/garage", "node", "id", "-q");
                if (res.getExitCode() == 0 && res.getStdout() != null && !res.getStdout().isBlank()) {
                    nodeId = res.getStdout().trim().split("@")[0].trim();
                    break;
                }
                Thread.sleep(250);
            }
            assertThat(nodeId).isNotBlank();
            GARAGE.execInContainer("/garage", "layout", "assign", "-z", "dc1", "-c", "1G", nodeId);
            GARAGE.execInContainer("/garage", "layout", "apply", "--version", "1");
            GARAGE.execInContainer("/garage", "bucket", "create", "ancora-ocr-files");
            ExecResult keyRes = GARAGE.execInContainer("/garage", "key", "create", "ancora-ocr-key");
            String keyOut = keyRes.getStdout() + "\n" + keyRes.getStderr();
            for (String line : keyOut.split("\\R")) {
                String trimmed = line.trim();
                if (trimmed.startsWith("Key ID:")) {
                    garageAccessKey = trimmed.substring("Key ID:".length()).trim();
                } else if (trimmed.startsWith("Secret key:")) {
                    garageSecretKey = trimmed.substring("Secret key:".length()).trim();
                }
            }
            assertThat(garageAccessKey).isNotBlank();
            assertThat(garageSecretKey).isNotBlank();
            GARAGE.execInContainer(
                    "/garage", "bucket", "allow", "--read", "--write", "--owner",
                    "ancora-ocr-files", "--key", "ancora-ocr-key"
            );
        } catch (Exception ex) {
            throw new IllegalStateException("Inizializzazione Garage S3 fallita per OcrPipelineIntegrationTest", ex);
        }
    }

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
    @Autowired
    private DocumentJobWorker documentJobWorker;
    @Autowired
    private AdminService adminService;

    @MockitoSpyBean
    private OcrPdfProcessor ocrPdfProcessor;

    private final HttpClient httpClient = HttpClient.newHttpClient();

    @BeforeEach
    void cleanState() {
        reset(ocrPdfProcessor);
        rateLimitService.resetAll();
        jdbcTemplate.execute("TRUNCATE TABLE users CASCADE");
    }

    @Test
    void F_120_to_F_122_scannedPdfUploadManualOcrAndChunkReindexingFlow() throws Exception {
        SessionClient user = createSignedInUser("ocr-studente@esempio.it", "user");

        // Simula prima un ambiente dove l'OCR automatico non parte subito -> stato 'recommended'
        doReturn(false).when(ocrPdfProcessor).isAvailable();

        byte[] scannedBytes = TestDocumentFixtures.createScannedPdfWithRenderedText("TERMODINAMICA CLASSICA");
        UUID docId = uploadPdfAndRunSingleJob(user, "dispensa-termodinamica.pdf", scannedBytes);

        // Il PDF è subito ready per la lettura e marcato ocrStatus='recommended'
        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.ocrStatus").value("recommended"))
                .andExpect(jsonPath("$.ocrPagesMissingText").value(1))
                .andExpect(jsonPath("$.renderVersion").value(1));

        // 0 chunk indicizzati finché non c'è testo
        Integer chunksBefore = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_chunks WHERE document_id = ?",
                Integer.class,
                docId
        );
        assertThat(chunksBefore).isZero();

        // Richiesta OCR manuale con lingua non valida -> 400
        mockMvc.perform(user.auth(post("/api/v1/documents/" + docId + "/ocr")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"language":"ita;echo pwn"}
                                """)))
                .andExpect(status().isBadRequest());

        // Richiesta OCR manuale valida -> 202 Accepted + idempotente
        mockMvc.perform(user.auth(post("/api/v1/documents/" + docId + "/ocr")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"language":"ita+eng","force":false}
                                """)))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("queued"))
                .andExpect(jsonPath("$.ocrLanguage").value("ita+eng"));

        mockMvc.perform(user.auth(post("/api/v1/documents/" + docId + "/ocr")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"language":"ita+eng"}
                                """)))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("queued"));

        Integer queuedJobs = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM jobs WHERE document_id = ? AND type = ? AND status = 'queued'",
                Integer.class,
                docId,
                OcrPipelineService.JOB_TYPE_OCR_DOCUMENT
        );
        assertThat(queuedJobs).isEqualTo(1);

        // Simula output OCR deterministico (funziona sia su Windows sia su Linux)
        doAnswer(inv -> {
            Path target = inv.getArgument(1);
            java.util.function.IntConsumer progress = inv.getArgument(4);
            if (progress != null) {
                progress.accept(1);
            }
            Files.write(target, TestDocumentFixtures.createValidPdf(
                    "Dispensa Termodinamica",
                    "Prof. Bianchi",
                    "Il secondo principio della termodinamica definisce la crescita dell'entropia nei sistemi isolati.",
                    null
            ));
            return null;
        }).when(ocrPdfProcessor).runOcrAndLinearize(any(), any(), anyString(), anyBoolean(), any(), any());

        assertThat(documentJobWorker.processNextAvailableJob()).isTrue();

        // Dopo OCR: status ready, ocrStatus ready, renderVersion=2, chunk indicizzati e full-text attivo
        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.ocrStatus").value("ready"))
                .andExpect(jsonPath("$.ocrPagesMissingText").value(0))
                .andExpect(jsonPath("$.renderVersion").value(2))
                .andExpect(jsonPath("$.ocrCompletedAt").isNotEmpty());

        Integer chunksAfter = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_chunks WHERE document_id = ?",
                Integer.class,
                docId
        );
        assertThat(chunksAfter).isGreaterThan(0);

        // Ricerca full-text in libreria trova subito la parola estratta dall'OCR ("entropia")
        mockMvc.perform(user.auth(get("/api/v1/documents").param("q", "entropia")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].id").value(docId.toString()))
                .andExpect(jsonPath("$.items[0].ocrStatus").value("ready"));
    }

    @Test
    void F_121_defaultManualOcrFailureKeepsDocumentReadyAndAdminCanRetry() throws Exception {
        SessionClient user = createSignedInUser("ocr-fail@esempio.it", "user");
        SessionClient admin = createSignedInUser("admin-ocr@esempio.it", "admin");

        // Anche con ocrmypdf disponibile, il default OCR_AUTO_ENQUEUE=false (ADR 0017) imposta 'recommended'
        // con ocrLanguage=null e ZERO job OCR_DOCUMENT auto-accodati.
        doReturn(true).when(ocrPdfProcessor).isAvailable();
        doThrow(new DocumentValidationException("ocr-corrupt", "Impossibile eseguire OCR sulla scansione."))
                .when(ocrPdfProcessor).runOcrAndLinearize(any(), any(), anyString(), anyBoolean(), any(), any());

        UUID docId = uploadPdfAndRunSingleJob(
                user, "scansione-rotta.pdf", TestDocumentFixtures.createScannedPdfWithoutTextLayer());

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.ocrStatus").value("recommended"))
                .andExpect(jsonPath("$.ocrLanguage").doesNotExist());

        Integer autoQueued = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM jobs WHERE document_id = ? AND type = ?",
                Integer.class,
                docId,
                OcrPipelineService.JOB_TYPE_OCR_DOCUMENT
        );
        assertThat(autoQueued).isZero();

        // L'utente avvia manualmente l'OCR scegliendo la lingua balcanica (hrv+srp_latn)
        mockMvc.perform(user.auth(post("/api/v1/documents/" + docId + "/ocr")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"language\":\"hrv+srp_latn\",\"force\":false}")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("queued"))
                .andExpect(jsonPath("$.ocrLanguage").value("hrv+srp_latn"));

        // Eseguiamo il job OCR fallimentare
        assertThat(documentJobWorker.processNextAvailableJob()).isTrue();

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.ocrStatus").value("failed"))
                .andExpect(jsonPath("$.ocrError").value("Impossibile eseguire OCR sulla scansione."));

        UUID failedJobId = jdbcTemplate.queryForObject(
                "SELECT id FROM jobs WHERE document_id = ? AND type = ? AND status = 'failed'",
                UUID.class,
                docId,
                OcrPipelineService.JOB_TYPE_OCR_DOCUMENT
        );
        assertThat(failedJobId).isNotNull();

        // Admin ritenta il lavoro fallito -> ocr_status torna 'queued'
        AdminDtos.AdminJobItem retried = adminService.retryJob(admin.userId, failedJobId);
        assertThat(retried.status()).isEqualTo("queued");

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ocrStatus").value("queued"))
                .andExpect(jsonPath("$.ocrError").isEmpty());
    }

    @Test
    void F_121_F_122_NF_03_cancelQueuedAndRunningOcrAndStaleRecovery() throws Exception {
        SessionClient owner = createSignedInUser("ocr-cancel-owner@esempio.it", "user");
        SessionClient intruder = createSignedInUser("ocr-cancel-intruder@esempio.it", "user");

        // 1. Annullamento immediato su job queued + rilascio slot coda utente + isolamento cross-tenant
        UUID docQueued = uploadPdfAndRunSingleJob(
                owner, "scansione-coda.pdf", TestDocumentFixtures.createScannedPdfWithoutTextLayer());
        mockMvc.perform(owner.auth(post("/api/v1/documents/" + docQueued + "/ocr")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"language\":\"script-latn\"}")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ocrStatus").value("queued"));

        mockMvc.perform(intruder.auth(delete("/api/v1/documents/" + docQueued + "/ocr")))
                .andExpect(status().isNotFound());

        mockMvc.perform(owner.auth(delete("/api/v1/documents/" + docQueued + "/ocr")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ocrStatus").value("recommended"))
                .andExpect(jsonPath("$.ocrCancelRequested").value(false))
                .andExpect(jsonPath("$.ocrPagesDone").value(0));

        String jobStatus = jdbcTemplate.queryForObject(
                "SELECT status FROM jobs WHERE document_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1",
                String.class,
                docQueued,
                OcrPipelineService.JOB_TYPE_OCR_DOCUMENT
        );
        assertThat(jobStatus).isEqualTo("cancelled");

        // 2. Annullamento su job in esecuzione: imposta ocrCancelRequested=true, POST /ocr -> 409 ocr-cancelling,
        //    e quando il worker osserva l'annullamento marca jobs.status='cancelled' (zero retry, renderVersion invariata).
        mockMvc.perform(owner.auth(post("/api/v1/documents/" + docQueued + "/ocr")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"language\":\"script-cyrl\"}")))
                .andExpect(status().isAccepted());

        doAnswer(inv -> {
            java.util.function.BooleanSupplier isCancelled = inv.getArgument(5);
            // Simula DELETE /ocr arrivato mentre ocrmypdf è in esecuzione
            mockMvc.perform(owner.auth(delete("/api/v1/documents/" + docQueued + "/ocr")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.ocrStatus").value("processing"))
                    .andExpect(jsonPath("$.ocrCancelRequested").value(true));
            // Nuovo POST /ocr mentre il worker sta terminando -> 409 ocr-cancelling
            mockMvc.perform(owner.auth(post("/api/v1/documents/" + docQueued + "/ocr")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"language\":\"ita+eng\"}")))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("ocr-cancelling"));
            assertThat(isCancelled.getAsBoolean()).isTrue();
            throw new study.ancora.library.pipeline.OcrCancelledException("Annullato dal test");
        }).when(ocrPdfProcessor).runOcrAndLinearize(any(), any(), anyString(), anyBoolean(), any(), any());

        assertThat(documentJobWorker.processNextAvailableJob()).isTrue();

        mockMvc.perform(owner.auth(get("/api/v1/documents/" + docQueued)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.ocrStatus").value("recommended"))
                .andExpect(jsonPath("$.ocrCancelRequested").value(false))
                .andExpect(jsonPath("$.renderVersion").value(1));

        String runningCancelledStatus = jdbcTemplate.queryForObject(
                "SELECT status FROM jobs WHERE document_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1",
                String.class,
                docQueued,
                OcrPipelineService.JOB_TYPE_OCR_DOCUMENT
        );
        assertThat(runningCancelledStatus).isEqualTo("cancelled");

        // 3. Stale running recovery: recupera OCR bloccato da 60 min ma NON tocca TRANSCRIBE_MEDIA vivo a 35 min
        DocumentEntity staleOcrDoc = insertQuickDoc(owner.userId, "OCR Orfano", "pdf", "pdf", 12);
        staleOcrDoc.setOcrStatus("processing");
        staleOcrDoc.setOcrCancelRequested(true);
        documentRepository.save(staleOcrDoc);
        UUID staleOcrJobId = UUID.randomUUID();
        Instant sixtyMinAgo = Instant.now().minusSeconds(60 * 60L);
        jdbcTemplate.update(
                """
                INSERT INTO jobs (id, user_id, document_id, type, status, attempts, max_attempts, locked_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'running', 1, 2, ?, ?, ?)
                """,
                staleOcrJobId, owner.userId, staleOcrDoc.getId(), OcrPipelineService.JOB_TYPE_OCR_DOCUMENT,
                Timestamp.from(sixtyMinAgo), Timestamp.from(sixtyMinAgo), Timestamp.from(sixtyMinAgo)
        );

        DocumentEntity liveMediaDoc = insertQuickDoc(owner.userId, "Lezione Audio", "mp3", "media", 0);
        UUID liveTranscribeJobId = UUID.randomUUID();
        Instant thirtyFiveMinAgo = Instant.now().minusSeconds(35 * 60L);
        jdbcTemplate.update(
                """
                INSERT INTO jobs (id, user_id, document_id, type, status, attempts, max_attempts, locked_at, created_at, updated_at)
                VALUES (?, ?, ?, 'TRANSCRIBE_MEDIA', 'running', 1, 2, ?, ?, ?)
                """,
                liveTranscribeJobId, owner.userId, liveMediaDoc.getId(),
                Timestamp.from(thirtyFiveMinAgo), Timestamp.from(thirtyFiveMinAgo), Timestamp.from(thirtyFiveMinAgo)
        );

        int recovered = documentJobWorker.recoverStaleRunningJobs();
        assertThat(recovered).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM jobs WHERE id = ?", String.class, staleOcrJobId))
                .isEqualTo("cancelled");
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM jobs WHERE id = ?", String.class, liveTranscribeJobId))
                .isEqualTo("running");
        assertThat(documentRepository.findById(staleOcrDoc.getId()).orElseThrow().getOcrStatus())
                .isEqualTo("recommended");
    }

    @Test
    void F_122_ocrValidationRejectsNonPdfPageOverflowAndUserQueueLimit() throws Exception {
        SessionClient user = createSignedInUser("ocr-limits@esempio.it", "user");

        // Documento EPUB -> 400
        DocumentEntity epubDoc = insertQuickDoc(user.userId, "Romanzo", "epub", "ebook", 120);
        mockMvc.perform(user.auth(post("/api/v1/documents/" + epubDoc.getId() + "/ocr")))
                .andExpect(status().isBadRequest());

        // PDF oltre tetto 600 pagine -> 422
        DocumentEntity hugePdf = insertQuickDoc(user.userId, "Enciclopedia", "pdf", "pdf", 750);
        mockMvc.perform(user.auth(post("/api/v1/documents/" + hugePdf.getId() + "/ocr")))
                .andExpect(status().isUnprocessableEntity());

        // Limite 3 OCR contemporanei per utente -> il 4° restituisce 429
        for (int i = 0; i < 3; i++) {
            DocumentEntity pdf = insertQuickDoc(user.userId, "Dispensa " + i, "pdf", "pdf", 20);
            mockMvc.perform(user.auth(post("/api/v1/documents/" + pdf.getId() + "/ocr")))
                    .andExpect(status().isAccepted());
        }
        DocumentEntity fourthPdf = insertQuickDoc(user.userId, "Dispensa 4", "pdf", "pdf", 20);
        mockMvc.perform(user.auth(post("/api/v1/documents/" + fourthPdf.getId() + "/ocr")))
                .andExpect(status().isTooManyRequests());
    }

    private UUID uploadPdfAndRunSingleJob(SessionClient user, String filename, byte[] bytes) throws Exception {
        MvcResult initRes = mockMvc.perform(user.auth(post("/api/v1/uploads")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "filename", filename,
                                "sizeBytes", bytes.length,
                                "contentType", "application/pdf"
                        )))))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode initJson = objectMapper.readTree(initRes.getResponse().getContentAsString());
        String uploadId = initJson.get("uploadId").asText();
        String partUrl = initJson.get("remainingParts").get(0).get("url").asText();

        HttpResponse<Void> putRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(partUrl))
                        .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes))
                        .build(),
                HttpResponse.BodyHandlers.discarding()
        );
        assertThat(putRes.statusCode()).isBetween(200, 299);
        String etag = putRes.headers().firstValue("ETag")
                .or(() -> putRes.headers().firstValue("etag"))
                .orElse("\"part1\"");

        MvcResult completeRes = mockMvc.perform(user.auth(post("/api/v1/uploads/" + uploadId + "/complete")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "parts", List.of(Map.of("partNumber", 1, "etag", etag))
                        )))))
                .andExpect(status().isOk())
                .andReturn();
        UUID docId = UUID.fromString(
                objectMapper.readTree(completeRes.getResponse().getContentAsString()).get("id").asText()
        );
        assertThat(documentJobWorker.processNextAvailableJob()).isTrue();
        return docId;
    }

    private DocumentEntity insertQuickDoc(UUID userId, String title, String format, String renderKind, int pages) {
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setOriginalFormat(format);
        doc.setRenderKind(renderKind);
        doc.setOriginalKey("users/" + userId + "/documents/" + doc.getId() + "/original." + format);
        doc.setRenderKey("users/" + userId + "/documents/" + doc.getId() + "/render." + format);
        doc.setSizeBytes(1024L);
        doc.setPageCount(pages);
        doc.setStatus("ready");
        doc.setOcrStatus("pdf".equals(renderKind) ? "recommended" : "none");
        doc.setOcrPagesMissingText("pdf".equals(renderKind) ? pages : 0);
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        return documentRepository.save(doc);
    }

    private SessionClient createSignedInUser(String email, String role) throws Exception {
        UUID userId = UUID.randomUUID();
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(userId);
        user.setEmail(email);
        user.setPasswordHash(passwordEncoder.encode("PasswordOcr2026!"));
        user.setDisplayName("Test OCR");
        user.setRole(role);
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
                                "password", "PasswordOcr2026!"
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
