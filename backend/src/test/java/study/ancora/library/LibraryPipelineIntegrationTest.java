package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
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
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.imageio.ImageIO;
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
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.library.pipeline.DocumentJobWorker;
import study.ancora.storage.StorageProperties;

/**
 * Test di integrazione end-to-end della Fase 2 (PostgreSQL + pgvector e Garage S3 reali via Testcontainers):
 * caricamento multipart con ripresa (F-10), pipeline per tutti i 12 formati e copertine WebP <= 400 px
 * (F-11, F-12, NF-23), rifiuto di DRM / file ostili / zip bomb (F-11, NF-08), rimozione script EPUB (NF-06),
 * URL firmati S3 a 5 minuti (NF-05), ricerca full-text IT/EN su 500 libri < 300 ms (F-13, NF-24, NF-34),
 * tag (F-14), eliminazione libro e liberazione quota (F-15), e isolamento tra utenti.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Testcontainers
class LibraryPipelineIntegrationTest {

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
            .withDatabaseName("ancora_lib_test")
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
    static void registerDynamicProperties(DynamicPropertyRegistry registry) {
        initGarageOnce();
        String s3Endpoint = "http://" + GARAGE.getHost() + ":" + GARAGE.getMappedPort(3900);

        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("ancora.security.master-key", () -> "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=");
        registry.add("ancora.security.cookie-secure", () -> "false");
        registry.add("server.servlet.session.cookie.secure", () -> "false");
        registry.add("ancora.mail.provider", () -> "noop");
        registry.add("ancora.ratelimit.upload-capacity", () -> "500");
        registry.add("ancora.ratelimit.register-capacity", () -> "200");
        registry.add("ancora.ratelimit.login-capacity", () -> "200");
        registry.add("ancora.storage.endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.public-endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.region", () -> "garage");
        registry.add("ancora.storage.bucket", () -> "ancora-test");
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.storage.path-style-access", () -> "true");
        registry.add("ancora.storage.health-enabled", () -> "true");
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
            execGarage("/garage", "bucket", "create", "ancora-test");
            String keyOut = execGarage("/garage", "key", "create", "test-key");
            execGarage("/garage", "bucket", "allow", "--read", "--write", "--owner", "ancora-test", "--key", "test-key");

            garageAccessKey = extractRegex(keyOut, "Key ID:\\s+(\\S+)");
            garageSecretKey = extractRegex(keyOut, "Secret key:\\s+(\\S+)");
        } catch (Exception ex) {
            throw new IllegalStateException("Inizializzazione Garage S3 fallita", ex);
        }
    }

    private static String execGarage(String... cmd) throws Exception {
        ExecResult res = GARAGE.execInContainer(cmd);
        if (res.getExitCode() != 0) {
            throw new IllegalStateException("Errore comando Garage " + Arrays.toString(cmd) + ": " + res.getStderr());
        }
        return res.getStdout();
    }

    private static String extractRegex(String text, String pattern) {
        Matcher m = Pattern.compile(pattern).matcher(text);
        if (!m.find()) {
            throw new IllegalStateException("Pattern non trovato nell'output Garage: " + pattern);
        }
        return m.group(1);
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private DocumentRepository documentRepository;

    @Autowired
    private DocumentJobWorker documentJobWorker;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private S3Client s3Client;

    @Autowired
    private StorageProperties storageProperties;

    private final HttpClient httpClient = HttpClient.newHttpClient();

    @BeforeEach
    void cleanUsers() {
        userRepository.deleteAll();
    }

    @Test
    void F_10_multipartUploadResumesAfterInterruptionAndEnforcesFileAndQuotaLimits() throws Exception {
        SessionClient user = registerVerifiedUser("caricamento@esempio.it");

        // 1. Rifiuto file > 200 MB prima del trasferimento (F-10)
        mockMvc.perform(user.withCsrf(post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"filename\":\"gigante.pdf\",\"sizeBytes\":210000000}"))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("file-too-large"));

        // 2. Caricamento multipart reale su 2 parti (5 MB + ~1 MB) con interruzione e ripresa (F-10)
        byte[] basePdf = TestDocumentFixtures.createValidPdf(
                "Dispensa Multipart",
                "Marco R.",
                "Prima pagina del documento grande per test ripresa.",
                "Seconda pagina."
        );
        int targetSize = 5 * 1024 * 1024 + 512 * 1024; // 5.5 MB -> 2 blocchi da 5 MB + 0.5 MB
        byte[] multiPartPayload = Arrays.copyOf(basePdf, targetSize);
        // Assicura che %%EOF compaia anche in coda per qpdf/PDFBox o usa TXT per payload esteso
        byte[] largeTxt = buildLargeItalianText(targetSize);

        String fingerprint = "grande-saggio.txt:" + largeTxt.length + ":1710000000";
        MvcResult initRes = mockMvc.perform(user.withCsrf(post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"filename":"grande-saggio.txt","sizeBytes":%d,"contentType":"text/plain","clientFingerprint":"%s"}
                                """.formatted(largeTxt.length, fingerprint)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.totalParts").value(2))
                .andExpect(jsonPath("$.resumed").value(false))
                .andReturn();

        JsonNode initJson = objectMapper.readTree(initRes.getResponse().getContentAsString());
        UUID uploadId = UUID.fromString(initJson.get("uploadId").asText());
        int partSize = initJson.get("partSizeBytes").asInt();
        String part1Url = initJson.get("remainingParts").get(0).get("url").asText();
        assertThat(multiPartPayload).hasSize(targetSize);

        // Carica SOLO la parte 1 (5 MB) su Garage e simula caduta di rete prima della parte 2
        byte[] part1Bytes = Arrays.copyOfRange(largeTxt, 0, partSize);
        String etag1 = putPartToGarage(part1Url, part1Bytes);
        assertThat(etag1).isNotBlank();

        // Ripresa tramite POST /api/v1/uploads con lo stesso clientFingerprint -> restituisce parte 1 già caricata!
        MvcResult resumeRes = mockMvc.perform(user.withCsrf(post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"filename":"grande-saggio.txt","sizeBytes":%d,"contentType":"text/plain","clientFingerprint":"%s"}
                                """.formatted(largeTxt.length, fingerprint)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.uploadId").value(uploadId.toString()))
                .andExpect(jsonPath("$.resumed").value(true))
                .andExpect(jsonPath("$.completedParts.length()").value(1))
                .andExpect(jsonPath("$.completedParts[0].partNumber").value(1))
                .andExpect(jsonPath("$.remainingParts.length()").value(1))
                .andExpect(jsonPath("$.remainingParts[0].partNumber").value(2))
                .andReturn();

        // Verifica anche GET /api/v1/uploads/{id}
        mockMvc.perform(user.auth(get("/api/v1/uploads/" + uploadId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.completedParts.length()").value(1));

        JsonNode resumeJson = objectMapper.readTree(resumeRes.getResponse().getContentAsString());
        String etag1FromServer = resumeJson.get("completedParts").get(0).get("etag").asText();
        String part2Url = resumeJson.get("remainingParts").get(0).get("url").asText();

        byte[] part2Bytes = Arrays.copyOfRange(largeTxt, partSize, largeTxt.length);
        String etag2 = putPartToGarage(part2Url, part2Bytes);

        // Completa il caricamento
        MvcResult completeRes = mockMvc.perform(user.withCsrf(post("/api/v1/uploads/" + uploadId + "/complete"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"parts":[{"partNumber":1,"etag":%s},{"partNumber":2,"etag":%s}]}
                                """.formatted(
                                objectMapper.writeValueAsString(etag1FromServer),
                                objectMapper.writeValueAsString(etag2)
                        )))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("uploaded"))
                .andReturn();

        UUID docId = UUID.fromString(objectMapper.readTree(completeRes.getResponse().getContentAsString()).get("id").asText());
        assertThat(documentJobWorker.processNextAvailableJob()).isTrue();

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.hasCover").value(true));

        // 3. Controllo quota piano Free (2 GB): imposta storage vicino a 2 GB e verifica rifiuto (F-10)
        UserEntity entity = userRepository.findByEmailIgnoreCase("caricamento@esempio.it").orElseThrow();
        assertThat(entity.getStorageUsedBytes()).isEqualTo(largeTxt.length);
        entity.setStorageUsedBytes(2L * 1024 * 1024 * 1024 - 100);
        userRepository.save(entity);

        mockMvc.perform(user.withCsrf(post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"filename\":\"oltre-quota.pdf\",\"sizeBytes\":2048}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("storage-quota-exceeded"));
    }

    static Stream<Arguments> allTwelveSupportedFormats() throws Exception {
        return Stream.of(
                Arguments.of("manuale-fisica.pdf", "pdf", "pdf",
                        TestDocumentFixtures.createValidPdf("Manuale di Fisica", "Enrico Fermi",
                                "La meccanica quantistica studia le interazioni atomiche.", "Capitolo secondo.")),
                Arguments.of("promessi-estratto.epub", "epub", "ebook",
                        TestDocumentFixtures.createEpub("Estratto Classico", "Alessandro M.", "it",
                                "<p>Quel ramo del lago di Como che volge a mezzogiorno.</p>", true, false)),
                Arguments.of("appunti-kindle.mobi", "mobi", "ebook",
                        TestDocumentFixtures.createPalmMobi("Appunti_MOBI", "Carla Rossi", false)),
                Arguments.of("dispensa-azw3.azw3", "azw3", "ebook",
                        TestDocumentFixtures.createPalmMobi("Dispensa_AZW3", "Luca Verdi", false)),
                Arguments.of("racconto-pubblico-dominio.fb2", "fb2", "ebook",
                        TestDocumentFixtures.readTestdata("documents/racconto-pubblico-dominio.fb2")),
                Arguments.of("tavole-anatomia.cbz", "cbz", "ebook",
                        TestDocumentFixtures.createCbz(2)),
                Arguments.of("tabella-esami.docx", "docx", "ebook",
                        TestDocumentFixtures.createDocxWithTable("Piano di Studio", "Segreteria Didattica",
                                "Elenco degli insegnamenti fondamentali del semestre.", "Materia", "Crediti")),
                Arguments.of("lezioni-diritto.odt", "odt", "ebook",
                        TestDocumentFixtures.createOdt("Istituzioni di Diritto", "Giulia Neri",
                                "Fonti del diritto", "La Costituzione rappresenta la fonte primaria dell'ordinamento.")),
                Arguments.of("appunti-storia.rtf", "rtf", "ebook",
                        TestDocumentFixtures.readTestdata("documents/appunti-storia.rtf")),
                Arguments.of("saggio-italiano.txt", "txt", "ebook",
                        TestDocumentFixtures.readTestdata("documents/saggio-italiano.txt")),
                Arguments.of("english-study-notes.md", "md", "ebook",
                        TestDocumentFixtures.readTestdata("documents/english-study-notes.md")),
                Arguments.of("dispensa-chimica.html", "html", "ebook",
                        TestDocumentFixtures.readTestdata("documents/dispensa-chimica.html"))
        );
    }

    @ParameterizedTest(name = "F-11/F-12/NF-23 formato {1} ({0}) arriva a ready con copertina WebP <= 400 px")
    @MethodSource("allTwelveSupportedFormats")
    void F_11_F_12_NF_23_eachSupportedFormatReachesReadyWithWebpCoverUnder400Px(
            String filename,
            String expectedFormat,
            String expectedRenderKind,
            byte[] fileBytes
    ) throws Exception {
        SessionClient user = registerVerifiedUser("formato-" + expectedFormat + "@esempio.it");
        UUID docId = uploadSingleFileAndRunWorker(user, filename, fileBytes);

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.originalFormat").value(expectedFormat))
                .andExpect(jsonPath("$.renderKind").value(expectedRenderKind))
                .andExpect(jsonPath("$.hasCover").value(true))
                .andExpect(jsonPath("$.title").isNotEmpty());

        MvcResult coverRes = mockMvc.perform(user.auth(get("/api/v1/documents/" + docId + "/cover")))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "image/webp"))
                .andReturn();

        byte[] coverBytes = coverRes.getResponse().getContentAsByteArray();
        assertThat(coverBytes.length).isGreaterThan(20);
        assertThat(new String(coverBytes, 0, 4, StandardCharsets.US_ASCII)).isEqualTo("RIFF");
        assertThat(new String(coverBytes, 8, 4, StandardCharsets.US_ASCII)).isEqualTo("WEBP");

        BufferedImage decodedCover = ImageIO.read(new ByteArrayInputStream(coverBytes));
        assertThat(decodedCover).isNotNull();
        assertThat(decodedCover.getWidth()).isLessThanOrEqualTo(400);
    }

    @Test
    void F_12_scannedPdfWithoutTextLayerStillReachesReadyWithCover() throws Exception {
        SessionClient user = registerVerifiedUser("scansione@esempio.it");
        byte[] scannedPdf = TestDocumentFixtures.createScannedPdfWithoutTextLayer();
        UUID docId = uploadSingleFileAndRunWorker(user, "dispensa-scansionata.pdf", scannedPdf);

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.pageCount").value(1))
                .andExpect(jsonPath("$.hasCover").value(true));
    }

    @Test
    void NF_06_epubContainingScriptAndEventHandlersHasExecutableMarkupRemoved() throws Exception {
        SessionClient user = registerVerifiedUser("sicurezza-epub@esempio.it");
        byte[] epubWithScript = TestDocumentFixtures.createEpub(
                "Libro con Script",
                "Autore Test",
                "it",
                "<script>window.evil=true;</script><p onclick=\"alert('xss')\">Contenuto pulito e sicuro.</p>",
                false,
                false
        );

        UUID docId = uploadSingleFileAndRunWorker(user, "con-script.epub", epubWithScript);

        MvcResult contentRedirect = mockMvc.perform(user.auth(get("/api/v1/documents/" + docId + "/content")))
                .andExpect(status().isFound())
                .andReturn();

        String signedUrl = contentRedirect.getResponse().getHeader("Location");
        HttpResponse<byte[]> s3Res = httpClient.send(
                HttpRequest.newBuilder(URI.create(signedUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(s3Res.statusCode()).isEqualTo(200);

        String chapterXhtml = extractZipEntryUtf8(s3Res.body(), "OEBPS/chapter-1.xhtml");
        assertThat(chapterXhtml)
                .contains("Contenuto pulito e sicuro.")
                .doesNotContain("<script")
                .doesNotContain("window.evil")
                .doesNotContain("onclick");
    }

    static Stream<Arguments> hostileAndDrmFiles() throws Exception {
        return Stream.of(
                Arguments.of("protetto-drm.epub",
                        TestDocumentFixtures.createEpub("DRM Book", "Editore", "it", "<p>Bloccato</p>", false, true),
                        "DRM"),
                Arguments.of("protetto-drm.mobi",
                        TestDocumentFixtures.createPalmMobi("DRM_MOBI", "Editore", true),
                        "DRM"),
                Arguments.of("protetto-password.pdf",
                        TestDocumentFixtures.createDrmRestrictedPdf(),
                        "DRM"),
                Arguments.of("malformed.pdf",
                        TestDocumentFixtures.readTestdata("hostile/malformed.pdf"),
                        "PDF"),
                Arguments.of("fake-extension.pdf",
                        TestDocumentFixtures.readTestdata("hostile/fake-extension.pdf"),
                        "formato"),
                Arguments.of("zip-bomb.epub",
                        TestDocumentFixtures.createZipBombEpub(),
                        "zip bomb")
        );
    }

    @ParameterizedTest(name = "F-11/NF-08 file ostile {0} viene rifiutato con stato failed e messaggio chiaro")
    @MethodSource("hostileAndDrmFiles")
    void F_11_NF_08_hostileOrDrmFilesTransitionToFailedWithClearMessageAndKeepOriginalDownloadable(
            String filename,
            byte[] hostileBytes,
            String expectedKeywordCaseInsensitive
    ) throws Exception {
        String safeEmail = "ostile-" + filename.replaceAll("[^a-zA-Z0-9]", "") + "@esempio.it";
        SessionClient user = registerVerifiedUser(safeEmail);
        UUID docId = uploadSingleFileAndRunWorker(user, filename, hostileBytes);

        MvcResult docRes = mockMvc.perform(user.auth(get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("failed"))
                .andExpect(jsonPath("$.error").isNotEmpty())
                .andReturn();

        String errorMsg = objectMapper.readTree(docRes.getResponse().getContentAsString()).get("error").asText();
        assertThat(errorMsg.toLowerCase()).contains(expectedKeywordCaseInsensitive.toLowerCase());

        // Il file di lettura non è disponibile (409), ma l'originale resta scaricabile (SPEC.md Pipeline)
        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId + "/content")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("document-not-ready"));

        mockMvc.perform(user.auth(get("/api/v1/documents/" + docId + "/content").param("original", "true")))
                .andExpect(status().isFound());
    }

    @Test
    void NF_05_signedStorageUrlsExpireInFiveMinutesAndBlockUnsignedOrTamperedAccess() throws Exception {
        SessionClient user = registerVerifiedUser("firmati@esempio.it");
        byte[] txt = TestDocumentFixtures.readTestdata("documents/saggio-italiano.txt");
        UUID docId = uploadSingleFileAndRunWorker(user, "saggio-italiano.txt", txt);

        MvcResult redirectRes = mockMvc.perform(user.auth(get("/api/v1/documents/" + docId + "/content")))
                .andExpect(status().isFound())
                .andReturn();

        String signedUrl = redirectRes.getResponse().getHeader("Location");
        assertThat(signedUrl).contains("X-Amz-Expires=300"); // 5 minuti esatti (NF-05)

        // 1. Accesso con URL firmato valido -> 200 OK
        HttpResponse<byte[]> okRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(signedUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(okRes.statusCode()).isEqualTo(200);

        // 2. Accesso diretto all'oggetto S3 senza firma -> 403 Forbidden (bucket mai pubblico, NF-05)
        String unsignedUrl = signedUrl.substring(0, signedUrl.indexOf('?'));
        HttpResponse<String> unsignedRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(unsignedUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertThat(unsignedRes.statusCode()).isEqualTo(403);

        // 3. Accesso con firma manomessa -> 403 Forbidden
        String tamperedUrl = signedUrl.replaceAll("X-Amz-Signature=[0-9a-f]+",
                "X-Amz-Signature=0000000000000000000000000000000000000000000000000000000000000000");
        HttpResponse<String> tamperedRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(tamperedUrl)).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertThat(tamperedRes.statusCode()).isEqualTo(403);
    }

    @Test
    void F_12_F_13_F_14_F_15_NF_24_NF_34_stemmingSearch500BooksUnder300msTagsPatchAndDelete() throws Exception {
        SessionClient user = registerVerifiedUser("studioso@esempio.it");
        UserEntity userEntity = userRepository.findByEmailIgnoreCase("studioso@esempio.it").orElseThrow();

        // Carica testo italiano ("studio", "studiato") e appunti inglesi ("practiced", "Studying")
        UUID itDocId = uploadSingleFileAndRunWorker(
                user,
                "saggio-italiano.txt",
                TestDocumentFixtures.readTestdata("documents/saggio-italiano.txt")
        );
        UUID enDocId = uploadSingleFileAndRunWorker(
                user,
                "english-study-notes.md",
                TestDocumentFixtures.readTestdata("documents/english-study-notes.md")
        );

        // NF-34: cercando l'infinito "studiare" si trova il documento con "studio"/"studiato"
        mockMvc.perform(user.auth(get("/api/v1/documents").param("q", "studiare")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].id").value(itDocId.toString()));

        // NF-34: cercando "practice" si trova il documento inglese con "practiced"
        mockMvc.perform(user.auth(get("/api/v1/documents").param("q", "practice")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].id").value(enDocId.toString()));

        // F-12 & NF-34: modifica di titolo, autore e lingua nella scheda libro
        mockMvc.perform(user.withCsrf(patch("/api/v1/documents/" + itDocId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"title":"Arte della Memoria","author":"Giordano Bruno","language":"it"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Arte della Memoria"))
                .andExpect(jsonPath("$.author").value("Giordano Bruno"))
                .andExpect(jsonPath("$.language").value("it"));

        // F-14: creazione, rinomina, assegnazione multi-tag e filtro per più tag (F-13)
        UUID tagEsame = createTag(user, "Esame");
        UUID tagPriorita = createTag(user, "Priorità");

        mockMvc.perform(user.withCsrf(patch("/api/v1/tags/" + tagEsame))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Esame Finale\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Esame Finale"));

        mockMvc.perform(user.withCsrf(put("/api/v1/documents/" + itDocId + "/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"tagIds":["%s","%s"]}
                                """.formatted(tagEsame, tagPriorita)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tags.length()").value(2));

        mockMvc.perform(user.withCsrf(put("/api/v1/documents/" + enDocId + "/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"tagIds":["%s"]}
                                """.formatted(tagEsame)))
                .andExpect(status().isOk());

        // Filtro con 1 tag restituisce entrambi; con 2 tag restituisce solo itDocId (F-13)
        mockMvc.perform(user.auth(get("/api/v1/documents").param("tag", tagEsame.toString())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(2));

        mockMvc.perform(user.auth(get("/api/v1/documents")
                        .param("tag", tagEsame.toString())
                        .param("tag", tagPriorita.toString())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].id").value(itDocId.toString()));

        // Inserisce 500 libri nella libreria dell'utente e verifica ricerca < 300 ms e paginazione a cursore (NF-24, NF-34)
        seedFiveHundredBooks(userEntity.getId());

        // Warm-up query
        mockMvc.perform(user.auth(get("/api/v1/documents").param("q", "elettromagnetismo")))
                .andExpect(status().isOk());

        long startNanos = System.nanoTime();
        MvcResult search500Res = mockMvc.perform(user.auth(get("/api/v1/documents").param("q", "termodinamica")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andReturn();
        long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
        assertThat(elapsedMs).isLessThan(300L);
        assertThat(search500Res.getResponse().getContentAsString()).contains("Trattato Speciale 250");

        // Paginazione a cursore (limit default 30) e ordinamento per titolo (F-13, NF-24)
        MvcResult page1 = mockMvc.perform(user.auth(get("/api/v1/documents").param("sort", "title").param("limit", "30")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(30))
                .andExpect(jsonPath("$.nextCursor").isNotEmpty())
                .andReturn();
        String nextCursor = objectMapper.readTree(page1.getResponse().getContentAsString()).get("nextCursor").asText();

        mockMvc.perform(user.auth(get("/api/v1/documents")
                        .param("sort", "title")
                        .param("limit", "30")
                        .param("cursor", nextCursor)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(30));

        // F-15: eliminazione di itDocId rimuove riga DB, legami tag, file su Garage S3 e libera la quota
        DocumentEntity beforeDelete = documentRepository.findById(itDocId).orElseThrow();
        String originalKey = beforeDelete.getOriginalKey();
        String renderKey = beforeDelete.getRenderKey();
        String coverKey = beforeDelete.getCoverKey();
        long usedBefore = userRepository.findById(userEntity.getId()).orElseThrow().getStorageUsedBytes();

        mockMvc.perform(user.withCsrf(delete("/api/v1/documents/" + itDocId)))
                .andExpect(status().isNoContent());

        assertThat(documentRepository.findById(itDocId)).isEmpty();
        long usedAfter = userRepository.findById(userEntity.getId()).orElseThrow().getStorageUsedBytes();
        assertThat(usedAfter).isEqualTo(usedBefore - beforeDelete.getSizeBytes());

        for (String deletedKey : List.of(originalKey, renderKey, coverKey)) {
            assertThatThrownBy(() -> s3Client.headObject(HeadObjectRequest.builder()
                    .bucket(storageProperties.bucket())
                    .key(deletedKey)
                    .build()))
                    .isInstanceOf(NoSuchKeyException.class);
        }

        // Eliminazione di un tag personale (F-14)
        mockMvc.perform(user.withCsrf(delete("/api/v1/tags/" + tagPriorita)))
                .andExpect(status().isNoContent());
    }

    @Test
    void MultiUserIsolation_userBReceives404OnEveryUserADocumentTagAndUploadEndpoint() throws Exception {
        SessionClient userA = registerVerifiedUser("alice@esempio.it");
        SessionClient userB = registerVerifiedUser("bruno@esempio.it");

        UUID docA = uploadSingleFileAndRunWorker(
                userA,
                "saggio-italiano.txt",
                TestDocumentFixtures.readTestdata("documents/saggio-italiano.txt")
        );
        UUID docB = uploadSingleFileAndRunWorker(
                userB,
                "english-study-notes.md",
                TestDocumentFixtures.readTestdata("documents/english-study-notes.md")
        );
        UUID tagA = createTag(userA, "PrivatoAlice");

        MvcResult openUploadARes = mockMvc.perform(userA.withCsrf(post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"filename\":\"in-corso.txt\",\"sizeBytes\":64}"))
                .andExpect(status().isCreated())
                .andReturn();
        UUID uploadA = UUID.fromString(
                objectMapper.readTree(openUploadARes.getResponse().getContentAsString()).get("uploadId").asText()
        );

        // Utente B non vede docA o tagA nelle proprie liste
        mockMvc.perform(userB.auth(get("/api/v1/documents")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].id").value(docB.toString()));

        mockMvc.perform(userB.auth(get("/api/v1/tags")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // Utente B riceve 404 su ogni rotta con ID di Utente A
        mockMvc.perform(userB.auth(get("/api/v1/documents/" + docA)))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(patch("/api/v1/documents/" + docA))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Manomesso\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(put("/api/v1/documents/" + docA + "/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"tagIds\":[]}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(put("/api/v1/documents/" + docB + "/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"tagIds\":[\"" + tagA + "\"]}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.auth(get("/api/v1/documents/" + docA + "/content")))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.auth(get("/api/v1/documents/" + docA + "/content-url")))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.auth(get("/api/v1/documents/" + docA + "/position")))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(put("/api/v1/documents/" + docA + "/position"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locator\":{\"kind\":\"ebook\",\"cfi\":\"epubcfi(/6/2!/4:0)\"},\"progress\":0.5}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.auth(get("/api/v1/documents/" + docA + "/cover")))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(delete("/api/v1/documents/" + docA)))
                .andExpect(status().isNotFound());

        mockMvc.perform(userB.withCsrf(patch("/api/v1/tags/" + tagA))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Rubato\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(delete("/api/v1/tags/" + tagA)))
                .andExpect(status().isNotFound());

        mockMvc.perform(userB.auth(get("/api/v1/uploads/" + uploadA)))
                .andExpect(status().isNotFound());
        mockMvc.perform(userB.withCsrf(post("/api/v1/uploads/" + uploadA + "/complete"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"parts\":[{\"partNumber\":1,\"etag\":\"\\\"fake\\\"\"}]}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void F_20_F_21_NF_21_NF_22_signedContentUrlSupportsHttp206RangeRequestsForPdfAndEpub() throws Exception {
        SessionClient user = registerVerifiedUser("lettore-range@esempio.it");

        UUID pdfId = uploadSingleFileAndRunWorker(
                user,
                "manuale-range.pdf",
                TestDocumentFixtures.createValidPdf(
                        "Manuale Range",
                        "Autore PDF",
                        "Prima pagina per lettura parziale HTTP 206.",
                        "Seconda pagina del manuale."
                )
        );
        UUID epubId = uploadSingleFileAndRunWorker(
                user,
                "libro-range.epub",
                TestDocumentFixtures.createEpub(
                        "Libro Range",
                        "Autore EPUB",
                        "it",
                        "<p>Capitolo letto tramite HttpRangeReader senza scaricare tutto il file.</p>",
                        true,
                        false
                )
        );

        // NF-21: Range request (bytes=0-255) sul PDF firmato -> 206 Partial Content
        MvcResult pdfUrlRes = mockMvc.perform(user.auth(get("/api/v1/documents/" + pdfId + "/content-url")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.renderKind").value("pdf"))
                .andExpect(jsonPath("$.originalFormat").value("pdf"))
                .andReturn();
        String pdfSignedUrl = objectMapper.readTree(pdfUrlRes.getResponse().getContentAsString()).get("url").asText();
        assertThat(pdfSignedUrl).contains("X-Amz-Expires=300");

        HttpResponse<byte[]> pdfRangeRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(pdfSignedUrl))
                        .header("Range", "bytes=0-255")
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(pdfRangeRes.statusCode()).isEqualTo(206);
        assertThat(pdfRangeRes.body()).hasSize(256);
        assertThat(new String(pdfRangeRes.body(), 0, 5, StandardCharsets.US_ASCII)).isEqualTo("%PDF-");
        assertThat(pdfRangeRes.headers().firstValue("Content-Range").orElse("")).startsWith("bytes 0-255/");

        // NF-22: Range request iniziale e di coda (ZIP central directory per zip.js HttpRangeReader) sull'EPUB -> 206 Partial Content
        MvcResult epubUrlRes = mockMvc.perform(user.auth(get("/api/v1/documents/" + epubId + "/content-url")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.renderKind").value("ebook"))
                .andReturn();
        String epubSignedUrl = objectMapper.readTree(epubUrlRes.getResponse().getContentAsString()).get("url").asText();

        HttpResponse<byte[]> epubHeadRange = httpClient.send(
                HttpRequest.newBuilder(URI.create(epubSignedUrl))
                        .header("Range", "bytes=0-63")
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(epubHeadRange.statusCode()).isEqualTo(206);
        assertThat(epubHeadRange.body()).hasSize(64);
        assertThat(epubHeadRange.body()[0]).isEqualTo((byte) 'P');
        assertThat(epubHeadRange.body()[1]).isEqualTo((byte) 'K');
    }

    @Test
    void F_21_F_22_F_23_readingPositionAndPreferencesSyncAcrossDevicesWithLastWriteWins() throws Exception {
        SessionClient phoneSession = registerVerifiedUser("sincro@esempio.it");

        // Seconda sessione indipendente ("PC") dello stesso utente
        MvcResult anonCsrfRes = mockMvc.perform(get("/api/v1/auth/csrf")).andExpect(status().isOk()).andReturn();
        Cookie anonXsrf = anonCsrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(anonXsrf).isNotNull();
        MvcResult pcLoginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(anonXsrf)
                        .header("X-XSRF-TOKEN", anonXsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"sincro@esempio.it\",\"password\":\"PasswordSicura123!\"}"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie pcSessionCookie = pcLoginRes.getResponse().getCookie("ANCORA_SESSION");
        assertThat(pcSessionCookie).isNotNull();
        Cookie pcXsrf = mockMvc.perform(get("/api/v1/auth/csrf").cookie(pcSessionCookie))
                .andReturn().getResponse().getCookie("XSRF-TOKEN");
        assertThat(pcXsrf).isNotNull();
        SessionClient desktopSession = new SessionClient(pcSessionCookie, pcXsrf);

        // F-21: Preferenze del lettore salvate sul telefono e ritrovate identiche sul PC
        mockMvc.perform(phoneSession.withCsrf(put("/api/v1/settings"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "readerPrefs": {
                                    "fontFamily": "Literata",
                                    "fontSize": 21,
                                    "lineHeight": 1.75,
                                    "margin": "wide",
                                    "layout": "paginated",
                                    "theme": "sepia"
                                  }
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.readerPrefs.theme").value("sepia"));

        mockMvc.perform(desktopSession.auth(get("/api/v1/settings")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.readerPrefs.fontFamily").value("Literata"))
                .andExpect(jsonPath("$.readerPrefs.fontSize").value(21))
                .andExpect(jsonPath("$.readerPrefs.theme").value("sepia"));

        // Carica un EPUB e un PDF
        UUID epubId = uploadSingleFileAndRunWorker(
                phoneSession,
                "sincro.epub",
                TestDocumentFixtures.createEpub("Libro Sincronizzato", "Italo S.", "it",
                        "<p>Testo del capitolo sincronizzato tra telefono e PC.</p>", false, false)
        );
        UUID pdfId = uploadSingleFileAndRunWorker(
                phoneSession,
                "sincro.pdf",
                TestDocumentFixtures.createValidPdf("PDF Sincronizzato", "Autore", "Pag 1", "Pag 2")
        );

        // Posizione iniziale vuota (0%)
        mockMvc.perform(desktopSession.auth(get("/api/v1/documents/" + epubId + "/position")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.progress").value(0.0))
                .andExpect(jsonPath("$.locator").isEmpty());

        // Validazione locator non valido -> 400
        mockMvc.perform(phoneSession.withCsrf(put("/api/v1/documents/" + epubId + "/position"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locator\":{\"kind\":\"sconosciuto\"},\"progress\":0.2}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-locator"));

        // F-22 & F-23: Salva posizione CFI (42%) dal telefono -> il PC riparte dallo stesso CFI e vede 42% in libreria!
        mockMvc.perform(phoneSession.withCsrf(put("/api/v1/documents/" + epubId + "/position"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "locator": {"kind": "ebook", "cfi": "epubcfi(/6/4!/4/2/1:18)", "section": 0},
                                  "progress": 0.42
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.progress").value(0.42))
                .andExpect(jsonPath("$.locator.cfi").value("epubcfi(/6/4!/4/2/1:18)"));

        mockMvc.perform(desktopSession.auth(get("/api/v1/documents/" + epubId + "/position")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.progress").value(0.42))
                .andExpect(jsonPath("$.locator.cfi").value("epubcfi(/6/4!/4/2/1:18)"));

        mockMvc.perform(desktopSession.auth(get("/api/v1/documents/" + epubId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.progress").value(0.42))
                .andExpect(jsonPath("$.readingLocator.cfi").value("epubcfi(/6/4!/4/2/1:18)"));

        mockMvc.perform(desktopSession.auth(get("/api/v1/documents")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(epubId.toString()))
                .andExpect(jsonPath("$.items[0].progress").value(0.42));

        // F-22: Politica Last-Write-Wins -> un pacchetto offline più vecchio (1 ora prima) NON sovrascrive il 42%
        Instant staleTimestamp = Instant.now().minusSeconds(3600);
        mockMvc.perform(desktopSession.withCsrf(put("/api/v1/documents/" + epubId + "/position"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "locator": {"kind": "ebook", "cfi": "epubcfi(/6/2!/4/1:0)"},
                                  "progress": 0.05,
                                  "clientUpdatedAt": "%s"
                                }
                                """.formatted(staleTimestamp)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.progress").value(0.42))
                .andExpect(jsonPath("$.locator.cfi").value("epubcfi(/6/4!/4/2/1:18)"));

        // Salva posizione pagina PDF dal PC -> il telefono vede pagina 2 e 50%
        mockMvc.perform(desktopSession.withCsrf(put("/api/v1/documents/" + pdfId + "/position"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "locator": {"kind": "pdf", "page": 2},
                                  "progress": 0.5
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.progress").value(0.5));

        mockMvc.perform(phoneSession.auth(get("/api/v1/documents/" + pdfId + "/position")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.locator.page").value(2))
                .andExpect(jsonPath("$.progress").value(0.5));
    }

    // --- Helpers ---

    private UUID uploadSingleFileAndRunWorker(SessionClient user, String filename, byte[] bytes) throws Exception {
        MvcResult initRes = mockMvc.perform(user.withCsrf(post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"filename":"%s","sizeBytes":%d}
                                """.formatted(filename, bytes.length)))
                .andExpect(status().isCreated())
                .andReturn();

        JsonNode initJson = objectMapper.readTree(initRes.getResponse().getContentAsString());
        UUID uploadId = UUID.fromString(initJson.get("uploadId").asText());
        String putUrl = initJson.get("remainingParts").get(0).get("url").asText();

        String etag = putPartToGarage(putUrl, bytes);

        MvcResult completeRes = mockMvc.perform(user.withCsrf(post("/api/v1/uploads/" + uploadId + "/complete"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"parts":[{"partNumber":1,"etag":%s}]}
                                """.formatted(objectMapper.writeValueAsString(etag))))
                .andExpect(status().isOk())
                .andReturn();

        UUID docId = UUID.fromString(
                objectMapper.readTree(completeRes.getResponse().getContentAsString()).get("id").asText()
        );
        assertThat(documentJobWorker.processNextAvailableJob()).isTrue();
        return docId;
    }

    private String putPartToGarage(String presignedUrl, byte[] payload) throws Exception {
        HttpResponse<String> response = httpClient.send(
                HttpRequest.newBuilder(URI.create(presignedUrl))
                        .PUT(HttpRequest.BodyPublishers.ofByteArray(payload))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertThat(response.statusCode()).isEqualTo(200);
        return response.headers().firstValue("ETag")
                .or(() -> response.headers().firstValue("etag"))
                .orElseThrow(() -> new IllegalStateException("Header ETag mancante nella risposta Garage"));
    }

    private UUID createTag(SessionClient user, String name) throws Exception {
        MvcResult res = mockMvc.perform(user.withCsrf(post("/api/v1/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name":%s}
                                """.formatted(objectMapper.writeValueAsString(name))))
                .andExpect(status().isCreated())
                .andReturn();
        return UUID.fromString(objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asText());
    }

    private void seedFiveHundredBooks(UUID userId) {
        Timestamp now = Timestamp.from(Instant.now());
        List<Object[]> batch = new ArrayList<>(500);
        for (int i = 1; i <= 500; i++) {
            String title = i == 250 ? "Trattato Speciale 250" : "Volume Accademico " + i;
            String text = i == 250
                    ? "I principi della termodinamica governano l'entropia e gli scambi di calore nei sistemi isolati."
                    : "Capitolo introduttivo su algebra lineare, analisi matematica, elettromagnetismo e storia moderna.";
            batch.add(new Object[]{
                    UUID.randomUUID(),
                    userId,
                    title,
                    "Autore " + (i % 40),
                    "it",
                    "italian",
                    "epub",
                    "ebook",
                    4096L,
                    "ready",
                    text,
                    now,
                    now
            });
        }
        jdbcTemplate.batchUpdate(
                """
                INSERT INTO documents (
                    id, user_id, title, author, language, search_config,
                    original_format, render_kind, size_bytes, status, extracted_text,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                batch
        );
    }

    private SessionClient registerVerifiedUser(String email) throws Exception {
        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie anonXsrf = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(anonXsrf).isNotNull();

        MvcResult regRes = mockMvc.perform(post("/api/v1/auth/register")
                        .cookie(anonXsrf)
                        .header("X-XSRF-TOKEN", anonXsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"%s","password":"PasswordSicura123!","ageConfirmed":true,"termsAccepted":true,"locale":"it"}
                                """.formatted(email)))
                .andExpect(status().isCreated())
                .andReturn();

        UserEntity entity = userRepository.findByEmailIgnoreCase(email).orElseThrow();
        entity.setEmailVerifiedAt(Instant.now());
        userRepository.save(entity);

        Cookie session = regRes.getResponse().getCookie("ANCORA_SESSION");
        assertThat(session).isNotNull();

        MvcResult authCsrfRes = mockMvc.perform(get("/api/v1/auth/csrf").cookie(session))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrf = authCsrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrf).isNotNull();

        return new SessionClient(session, xsrf);
    }

    private static byte[] buildLargeItalianText(int targetBytes) {
        byte[] paragraph = ("Lo studio metodico della letteratura scientifica permette di collegare concetti, "
                + "verificare ipotesi sperimentali e consolidare i ricordi nel lungo periodo.\n\n")
                .getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[targetBytes];
        int pos = 0;
        while (pos < targetBytes) {
            int copyLen = Math.min(paragraph.length, targetBytes - pos);
            System.arraycopy(paragraph, 0, out, pos, copyLen);
            pos += copyLen;
        }
        return out;
    }

    private static String extractZipEntryUtf8(byte[] zipBytes, String entryName) throws Exception {
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entryName.equals(entry.getName())) {
                    return new String(zis.readAllBytes(), StandardCharsets.UTF_8);
                }
            }
        }
        throw new IllegalStateException("Voce ZIP non trovata: " + entryName);
    }

    record SessionClient(Cookie session, Cookie xsrf) {
        MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req) {
            return req.cookie(session);
        }

        MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder req) {
            return req.cookie(session, xsrf).header("X-XSRF-TOKEN", xsrf.getValue());
        }
    }
}
